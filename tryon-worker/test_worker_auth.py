"""高清试穿工作进程访问控制测试：未配置令牌时关闭入口，令牌错误时拒绝。"""

import os
import unittest
from types import SimpleNamespace
from unittest import mock

from fastapi import HTTPException

import app as worker_app


def fake_request(token: str | None) -> SimpleNamespace:
    headers = {}
    if token is not None:
        headers[worker_app.WORKER_TOKEN_HEADER] = token
    return SimpleNamespace(headers=headers)


class TokenValidTest(unittest.TestCase):
    def test_correct_token_accepted(self):
        self.assertTrue(worker_app.token_valid("secret-token", "secret-token"))

    def test_wrong_token_rejected(self):
        self.assertFalse(worker_app.token_valid("wrong", "secret-token"))

    def test_missing_provided_rejected(self):
        self.assertFalse(worker_app.token_valid(None, "secret-token"))
        self.assertFalse(worker_app.token_valid("", "secret-token"))

    def test_missing_expected_rejected_fail_closed(self):
        self.assertFalse(worker_app.token_valid("secret-token", None))
        self.assertFalse(worker_app.token_valid("secret-token", ""))


class RequireWorkerTokenTest(unittest.TestCase):
    def test_not_configured_returns_503(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            with self.assertRaises(HTTPException) as ctx:
                worker_app.require_worker_token(fake_request("anything"))
        self.assertEqual(ctx.exception.status_code, 503)
        self.assertEqual(ctx.exception.detail, "WORKER_NOT_CONFIGURED")

    def test_wrong_token_returns_401(self):
        with mock.patch.dict(os.environ, {worker_app.WORKER_TOKEN_ENV: "secret-token"}):
            with self.assertRaises(HTTPException) as ctx:
                worker_app.require_worker_token(fake_request("wrong"))
        self.assertEqual(ctx.exception.status_code, 401)
        self.assertEqual(ctx.exception.detail, "WORKER_UNAUTHORIZED")

    def test_correct_token_passes(self):
        with mock.patch.dict(os.environ, {worker_app.WORKER_TOKEN_ENV: "secret-token"}):
            worker_app.require_worker_token(fake_request("secret-token"))


if __name__ == "__main__":
    unittest.main()
