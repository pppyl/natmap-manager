"""Regression tests for HTTP origin selection during Pages deployment."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from pages_projects import CloudflareError, PagesProjects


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
