"""TEST ONLY: stands in for nwp500-python in the packaging tests.

The tests copy this into a test machine's environment with a .pth file. It is
not part of the package or the RPM, and the program has no switch that uses it.
The only accepted password is the made-up "correct-test-password".
"""

from types import SimpleNamespace


class AuthenticationError(Exception):
    pass


class InvalidCredentialsError(AuthenticationError):
    pass


class NavienAuthClient:
    def __init__(self, email, password, **_):
        self.password = password

    async def __aenter__(self):
        if self.password != "correct-test-password":
            raise InvalidCredentialsError("rejected")
        return self

    async def __aexit__(self, *_):
        return None


class NavienAPIClient:
    def __init__(self, auth_client):
        pass

    async def list_devices(self):
        return [
            SimpleNamespace(
                device_info=SimpleNamespace(device_name="Test heater", mac_address="aabbccddeeff"),
                location=SimpleNamespace(city="Testville"),
            )
        ]


class NavienMqttClient:
    def __init__(self, auth_client, **_):
        self.callback = None

    async def connect(self):
        return True

    async def subscribe_device_status(self, device, callback):
        self.callback = callback

    async def request_device_status(self, device):
        self.callback(SimpleNamespace(dhw_temperature=121.0))

    async def disconnect(self):
        return None
