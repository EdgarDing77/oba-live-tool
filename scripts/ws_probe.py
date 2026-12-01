#!/usr/bin/env python3
"""零依赖 WebSocket 客户端，用于探测 oba-live-tool 的评论广播服务。

用法: python3 ws_probe.py [host] [port] [seconds]
"""
import base64
import json
import os
import socket
import struct
import sys
import time

HOST = sys.argv[1] if len(sys.argv) > 1 else "127.0.0.1"
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 12354
DURATION = float(sys.argv[3]) if len(sys.argv) > 3 else 20.0


def handshake(sock: socket.socket) -> None:
    key = base64.b64encode(os.urandom(16)).decode()
    req = (
        f"GET / HTTP/1.1\r\n"
        f"Host: {HOST}:{PORT}\r\n"
        "Upgrade: websocket\r\n"
        "Connection: Upgrade\r\n"
        f"Sec-WebSocket-Key: {key}\r\n"
        "Sec-WebSocket-Version: 13\r\n\r\n"
    )
    sock.sendall(req.encode())
    buf = b""
    while b"\r\n\r\n" not in buf:
        chunk = sock.recv(4096)
        if not chunk:
            raise RuntimeError("握手期间连接被关闭")
        buf += chunk
    header, _, rest = buf.partition(b"\r\n\r\n")
    print("--- 握手响应 ---")
    print(header.decode(errors="replace"))
    if b"101" not in header.split(b"\r\n")[0]:
        raise RuntimeError("服务端未返回 101 Switching Protocols")
    return rest


def read_exact(sock: socket.socket, n: int, buf: bytes) -> bytes:
    while len(buf) < n:
        chunk = sock.recv(65536)
        if not chunk:
            raise RuntimeError("连接已关闭")
        buf += chunk
    return buf


def decode_frames(sock: socket.socket, buf: bytes, deadline: float):
    """持续解帧，直到 deadline。返回 (新buf, 消息列表)。"""
    msgs = []
    while True:
        # 至少要 2 字节头
        if len(buf) < 2:
            sock.settimeout(max(0.1, deadline - time.time()))
            try:
                chunk = sock.recv(65536)
            except socket.timeout:
                return buf, msgs
            if not chunk:
                return buf, msgs
            buf += chunk
            continue

        b0, b1 = buf[0], buf[1]
        opcode = b0 & 0x0F
        masked = b1 & 0x80
        length = b1 & 0x7F
        offset = 2

        if length == 126:
            buf = read_exact(sock, 4, buf)
            length = struct.unpack(">H", buf[2:4])[0]
            offset = 4
        elif length == 127:
            buf = read_exact(sock, 10, buf)
            length = struct.unpack(">Q", buf[2:10])[0]
            offset = 10

        mask_key = b""
        if masked:
            buf = read_exact(sock, offset + 4, buf)
            mask_key = buf[offset : offset + 4]
            offset += 4

        total = offset + length
        buf = read_exact(sock, total, buf)
        payload = buf[offset:total]
        buf = buf[total:]

        if masked:
            payload = bytes(b ^ mask_key[i % 4] for i, b in enumerate(payload))

        if opcode == 0x8:
            print("[!] 服务端关闭连接")
            return buf, msgs
        if opcode == 0x9:  # ping -> pong
            continue
        if opcode in (0x1, 0x2):
            msgs.append((opcode, payload))
        # 10 = pong
    return buf, msgs


def main() -> None:
    print(f"[+] 连接 ws://{HOST}:{PORT} …")
    sock = socket.create_connection((HOST, PORT), timeout=10)
    sock.settimeout(5)
    rest = handshake(sock)
    print(f"[+] 握手成功，开始监听 {DURATION}s …\n")

    deadline = time.time() + DURATION
    buf, msgs = decode_frames(sock, rest, deadline)
    sock.close()

    if not msgs:
        print("[-] 未收到任何消息（直播间可能没有新评论/监听已停止）")
        return

    print(f"[+] 共收到 {len(msgs)} 条消息\n")
    for i, (opcode, payload) in enumerate(msgs, 1):
        opname = "text" if opcode == 0x1 else "binary"
        try:
            obj = json.loads(payload.decode("utf-8"))
        except Exception:
            print(f"--- #{i} [{opname}] raw: {payload[:400]!r}")
            continue
        print(f"--- #{i} [{opname}]")
        print(json.dumps(obj, ensure_ascii=False, indent=2))
        print()


if __name__ == "__main__":
    main()
