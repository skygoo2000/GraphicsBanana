"""Local Gemini credential. Never passes the secret in process arguments or logs."""
import ctypes as c
import hmac
import os
import pwd
import re
import subprocess
import sys

SERVICE = b"ParallaxLab.GEMINI_API_KEY"
ACCOUNT = pwd.getpwuid(os.getuid()).pw_name.encode()
NOT_FOUND = -25300
DUPLICATE = -25299


class Keychain:
    def __init__(self):
        self.sec = c.CDLL("/System/Library/Frameworks/Security.framework/Security")
        self.cf = c.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
        ptr, size = c.c_void_p, c.c_uint32
        identity = [ptr, size, c.c_char_p, size, c.c_char_p]
        self.sec.SecKeychainFindGenericPassword.argtypes = identity + [c.POINTER(size), c.POINTER(ptr), c.POINTER(ptr)]
        self.sec.SecKeychainAddGenericPassword.argtypes = identity + [size, c.c_char_p, c.POINTER(ptr)]
        self.sec.SecKeychainItemModifyAttributesAndData.argtypes = [ptr, ptr, size, c.c_char_p]
        self.sec.SecKeychainItemFreeContent.argtypes = [ptr, ptr]
        self.cf.CFRelease.argtypes = [ptr]
        self.cf.CFRelease.restype = None
        self.identity = (None, len(SERVICE), SERVICE, len(ACCOUNT), ACCOUNT)

    @staticmethod
    def check(code):
        if code:
            raise RuntimeError(f"Cannot access the login keychain (system status {code}).")

    def read(self):
        size, data = c.c_uint32(), c.c_void_p()
        code = self.sec.SecKeychainFindGenericPassword(*self.identity, c.byref(size), c.byref(data), None)
        if code == NOT_FOUND:
            return None
        self.check(code)
        try:
            return c.string_at(data, size.value)
        finally:
            self.sec.SecKeychainItemFreeContent(None, data)

    def save(self, value):
        code = self.sec.SecKeychainAddGenericPassword(*self.identity, len(value), value, None)
        if code == DUPLICATE:
            item = c.c_void_p()
            self.check(self.sec.SecKeychainFindGenericPassword(*self.identity, None, None, c.byref(item)))
            try:
                code = self.sec.SecKeychainItemModifyAttributesAndData(item, None, len(value), value)
            finally:
                self.cf.CFRelease(item)
        self.check(code)


def api_key():
    value = os.environ.get("GEMINI_API_KEY", "").strip()
    if value:
        return value
    if sys.platform != "darwin":
        return None
    saved = Keychain().read()
    return saved.decode("ascii") if saved else None


def save_clipboard():
    result = subprocess.run(["/usr/bin/pbpaste"], capture_output=True)
    value = result.stdout.strip()
    if result.returncode or not re.fullmatch(rb"(?:AIza|AQ\.)[A-Za-z0-9_.-]{20,200}", value):
        raise ValueError("剪贴板中未识别到完整的 Google API 密钥。请重新复制后再运行。")
    keychain = Keychain()
    keychain.save(value)
    if not hmac.compare_digest(keychain.read() or b"", value):
        raise RuntimeError("钥匙串读回校验失败。")
    print("Gemini 密钥已保存到登录钥匙串，且已通过本地读回校验。")


if __name__ == "__main__":
    try:
        save_clipboard()
    except (OSError, RuntimeError, ValueError) as exc:
        sys.exit(str(exc))
