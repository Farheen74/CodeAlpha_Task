import base64
import json
import os
import socket
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import server


class TaskflowAPITests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.original_db = server.DB_PATH
        self.original_secret = server.SECRET
        server.DB_PATH = Path(self.temp_dir.name) / "test.db"
        server.SECRET = b"test-signing-secret-for-unit-tests"
        server.init_db()
        self.httpd = server.Server(("127.0.0.1", 0), server.Handler)
        self.base = "http://127.0.0.1:" + str(self.httpd.server_address[1])
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=2)
        server.DB_PATH = self.original_db
        server.SECRET = self.original_secret
        self.temp_dir.cleanup()

    def request(self, method, path, body=None, token=None):
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        request = Request(
            self.base + path,
            data=json.dumps(body).encode() if body is not None else None,
            headers=headers,
            method=method,
        )
        try:
            with urlopen(request, timeout=3) as response:
                return response.status, json.loads(response.read())
        except HTTPError as error:
            return error.code, json.loads(error.read())

    def register(self, name, email):
        status, result = self.request("POST", "/api/auth/register", {
            "name": name, "email": email, "password": "a-strong-password",
        })
        self.assertEqual(status, 201)
        return result

    def connect_websocket(self, token):
        key = base64.b64encode(os.urandom(16)).decode()
        sock = socket.create_connection(self.httpd.server_address, timeout=3)
        sock.settimeout(3)
        stream = sock.makefile("rb")
        sock.sendall((
            f"GET /ws?token={token} HTTP/1.1\r\n"
            f"Host: 127.0.0.1:{self.httpd.server_address[1]}\r\n"
            "Upgrade: websocket\r\nConnection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n"
        ).encode())
        self.assertIn(b"101", stream.readline())
        while stream.readline() not in (b"\r\n", b""):
            pass
        return sock, stream

    @staticmethod
    def read_websocket_event(stream):
        first, second = stream.read(2)
        length = second & 0x7F
        if length == 126:
            length = int.from_bytes(stream.read(2), "big")
        elif length == 127:
            length = int.from_bytes(stream.read(8), "big")
        return json.loads(stream.read(length))

    def test_application_assets_are_served(self):
        with urlopen(self.base + "/", timeout=3) as response:
            page = response.read().decode()
            self.assertEqual(response.status, 200)
            self.assertIn("Taskflow — Make work flow", page)
        with urlopen(self.base + "/app.js", timeout=3) as response:
            script = response.read().decode()
            self.assertEqual(response.status, 200)
            self.assertIn("connectSocket", script)

    def test_project_tasks_comments_and_member_access(self):
        owner = self.register("Avery Stone", "avery@example.com")
        teammate = self.register("Jordan Lee", "jordan@example.com")

        status, project = self.request("POST", "/api/projects", {
            "name": "Website refresh", "description": "A collaborative launch.",
        }, owner["token"])
        self.assertEqual(status, 201)

        status, task = self.request("POST", "/api/tasks", {
            "project_id": project["id"], "title": "Design the home page",
            "assignee_id": teammate["user"]["id"], "priority": "high",
        }, owner["token"])
        self.assertEqual(status, 400)
        self.assertIn("member", task["error"])

        status, _ = self.request("POST", f"/api/projects/{project['id']}/members", {
            "email": "jordan@example.com",
        }, owner["token"])
        self.assertEqual(status, 201)

        status, task = self.request("POST", "/api/tasks", {
            "project_id": project["id"], "title": "Design the home page",
            "assignee_id": teammate["user"]["id"], "priority": "high",
        }, owner["token"])
        self.assertEqual(status, 201)
        self.assertEqual(task["priority"], "high")

        status, comment = self.request("POST", f"/api/tasks/{task['id']}/comments", {
            "content": "Let's share a first draft tomorrow.",
        }, teammate["token"])
        self.assertEqual(status, 201)
        self.assertEqual(comment["user_name"], "Jordan Lee")

        status, updated = self.request("PATCH", f"/api/tasks/{task['id']}", {
            "status": "in_progress",
        }, teammate["token"])
        self.assertEqual(status, 200)
        self.assertEqual(updated["status"], "in_progress")

        status, data = self.request("GET", f"/api/projects/{project['id']}", token=teammate["token"])
        self.assertEqual(status, 200)
        self.assertEqual(len(data["members"]), 2)
        self.assertEqual(data["tasks"][0]["comment_count"], 1)

    def test_project_access_is_private_to_members(self):
        owner = self.register("Casey Rivera", "casey@example.com")
        other = self.register("Taylor Quinn", "taylor@example.com")
        _, project = self.request("POST", "/api/projects", {"name": "Private work"},
                                  owner["token"])
        status, response = self.request("GET", f"/api/projects/{project['id']}",
                                        token=other["token"])
        self.assertEqual(status, 404)
        self.assertEqual(response["error"], "Project not found.")

    def test_invited_online_member_receives_live_project_updates(self):
        owner = self.register("Morgan Reed", "morgan@example.com")
        teammate = self.register("Riley Park", "riley@example.com")
        sock, stream = self.connect_websocket(teammate["token"])
        try:
            _, project = self.request("POST", "/api/projects", {"name": "Team launch"},
                                      owner["token"])
            status, _ = self.request("POST", f"/api/projects/{project['id']}/members", {
                "email": "riley@example.com",
            }, owner["token"])
            self.assertEqual(status, 201)

            first = self.read_websocket_event(stream)
            second = self.read_websocket_event(stream)
            self.assertEqual(first["event"], "notification")
            self.assertEqual(second["event"], "member.added")

            status, task = self.request("POST", "/api/tasks", {
                "project_id": project["id"], "title": "Share the launch plan",
            }, owner["token"])
            self.assertEqual(status, 201)
            update = self.read_websocket_event(stream)
            self.assertEqual(update["event"], "task.created")
            self.assertEqual(update["data"]["id"], task["id"])
        finally:
            sock.close()

    def test_websocket_receives_authenticated_project_updates(self):
        owner = self.register("Morgan Reed", "morgan@example.com")
        sock, stream = self.connect_websocket(owner["token"])
        try:
            status, project = self.request("POST", "/api/projects", {"name": "Live project"},
                                           owner["token"])
            self.assertEqual(status, 201)
            message = self.read_websocket_event(stream)
            self.assertEqual(message["event"], "project.created")
            self.assertEqual(message["data"]["id"], project["id"])
        finally:
            sock.close()


if __name__ == "__main__":
    unittest.main()
