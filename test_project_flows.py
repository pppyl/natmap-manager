"""Regression tests for HTTP origin selection during Pages deployment."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from natmap_manager import Manager, Project, Task, create_app
from pages_projects import CloudflareError, PagesProjects


class DashboardTests(TestCase):
    def setUp(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        self.settings = root / "settings.json"
        self.projects = root / "projects.json"
        self.settings.write_text('{"redirect": {"token": "test-only"}}', encoding="utf-8")
        self.manager = Manager(self.settings, self.projects)
        self.web = Project("demo", "Web", 5000, entry="https://demo.pages.dev", owner="test-owner")

    def test_dashboard_actions_return_inline_feedback_without_leaving_flash_messages(self):
        self.manager.store(self.web)
        self.manager.tasks["demo"] = Task("运行中", self.web, thread=Mock(), bind_port=50001)
        client = create_app(self.manager).test_client()
        body = {"csrf": client.get("/csrf").get_json()["csrf"], "slug": "demo", "inline": "1"}
        headers = {"Accept": "application/json"}
        stopped = client.post("/project/stop-all", data=body, headers=headers)
        self.assertEqual(stopped.status_code, 200)
        self.assertFalse(stopped.get_json()["error"])
        self.assertIn("1 个", stopped.get_json()["message"])
        repeated = client.post("/project/stop", data=body, headers=headers)
        self.assertEqual(repeated.status_code, 422)
        self.assertTrue(repeated.get_json()["error"])
        with client.session_transaction() as session:
            self.assertNotIn("_flashes", session)

    def test_filter_counts_and_addresses_use_current_status(self):
        self.manager.store(self.web)
        client = create_app(self.manager).test_client()
        task = Task("运行中", self.web, thread=Mock(), bind_port=50001)
        self.manager.tasks["demo"] = task
        address = "http://203.0.113.10:20000"
        for detail, group, label, expected in (
            ("等待本地服务 127.0.0.1:5000 启动。", "pending", "等待服务", ""),
            ("等待固定入口确认。\n直连地址 " + address, "pending", "更新入口", address),
            ("固定入口更新暂未确认。\n直连地址 " + address, "error", "入口待重试", address),
            ("固定入口 https://demo.pages.dev/\n直连地址 " + address, "online", "运行中", address),
            ("NATMap 正在重连。", "pending", "正在重连", ""),
        ):
            with self.subTest(group=group, label=label):
                task.detail = detail
                response = client.get("/status")
                row = response.get_json()[0]
                self.assertEqual((row["status_group"], row["status_label"], row["direct_address"]),
                                 (group, label, expected))
                self.assertEqual(row["effective_scheme"], "http")
                self.assertTrue(row["can_stop"])
                document = client.get("/").get_data(as_text=True)
                self.assertIn(f'data-group="{group}"', document)
                self.assertIn(f'data-current-address="{expected}"', document)
                self.assertEqual(client.get("/status", headers={"If-None-Match": response.headers["ETag"]}).status_code, 304)
        task.phase = "已停止"
        row = client.get("/status").get_json()[0]
        self.assertEqual(row["status_group"], "idle")
        self.assertFalse(row["can_stop"])

    def test_dashboard_and_platform_render_on_fresh_install(self):
        client = create_app(self.manager).test_client()
        for url in ("/", "/project/new", "/platform"):
            response = client.get(url)
            self.assertEqual(response.status_code, 200)
            self.assertIn(b"data-theme-toggle", response.data)
            self.assertIn(b"data-size-toggle", response.data)


class PagesTransportTests(TestCase):
    def setUp(self):
        workspace = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch("pages_projects.TEMP_DIR", workspace))
        self.enterContext(patch("pages_projects.pages_config", return_value={}))
        self.pages = PagesProjects(SimpleNamespace(account_id="local", database_id="test-db", database_name="test"))
        self.pages.token = Mock(return_value="test-only")
        self.pages.prepare_database = Mock()
        self.pages.api = Mock()
        self.pages.wrangler = Mock(side_effect=self.capture_deployment)
        self.deployments = []

    def capture_deployment(self, *args, cwd):
        config = json.loads((cwd / "wrangler.jsonc").read_text(encoding="utf-8"))
        self.assertTrue((cwd / "public" / "http-origin.js").is_file())
        self.deployments.append(config["vars"])
        return SimpleNamespace(returncode=0)

    def project(self, mode, transport=None):
        variables = {
            "NATMAP_PROJECT": {"value": "demo"},
            "NATMAP_MANAGER_ID": {"value": "owner"},
            "NATMAP_WEB_MODE": {"value": mode},
            "REDIRECT_TOKEN": {"type": "secret_text"},
        }
        if transport:
            variables["NATMAP_HTTP_TRANSPORT"] = {"value": transport}
        return {
            "subdomain": "demo.pages.dev", "production_branch": "main",
            "deployment_configs": {"production": {
                "env_vars": variables, "d1_databases": {"REDIRECT_DB": {"id": "test-db"}},
            }},
        }

    def test_new_and_retried_proxies_deploy_with_socket_transport(self):
        initial = self.project("proxy")
        final = self.project("proxy", "socket")
        self.pages.api.side_effect = [None, initial, final, initial, final]
        for _ in range(2):
            self.pages.provision("demo", "owner", "test-only", web_mode="proxy")
        self.assertEqual([d["NATMAP_HTTP_TRANSPORT"] for d in self.deployments], ["socket", "socket"])

    def test_switch_from_redirect_and_reapply_legacy_proxy(self):
        for previous in ("redirect", "proxy"):
            with self.subTest(previous=previous):
                self.pages.api.side_effect = [self.project(previous), self.project("proxy", "socket")]
                self.pages.set_web_access("demo", "https://demo.pages.dev", "owner", "proxy", "")
        self.assertEqual([d["NATMAP_HTTP_TRANSPORT"] for d in self.deployments], ["socket", "socket"])

    def test_deployment_must_confirm_transport_and_respect_explicit_choice(self):
        self.pages.api.side_effect = [self.project("proxy"), self.project("proxy")]
        with self.assertRaises(CloudflareError):
            self.pages.set_web_access("demo", "https://demo.pages.dev", "owner", "proxy", "")
        self.pages.api.side_effect = [self.project("redirect", "fetch"), self.project("proxy", "fetch")]
        self.pages.set_web_access("demo", "https://demo.pages.dev", "owner", "proxy", "")
        self.assertEqual(self.deployments[-1]["NATMAP_HTTP_TRANSPORT"], "fetch")
