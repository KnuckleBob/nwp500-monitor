"""TEST ONLY: exercise awscrt's threads, native code and TLS under the sandbox."""

from awscrt import io, mqtt

group = io.EventLoopGroup(2)
bootstrap = io.ClientBootstrap(group, io.DefaultHostResolver(group))
tls = io.ClientTlsContext(io.TlsContextOptions())
client = mqtt.Client(bootstrap, tls)
connection = mqtt.Connection(client=client, host_name="localhost", port=18883, client_id="probe")
try:
    connection.connect().result(20)
except Exception as error:  # nothing listens with MQTT there
    print("awscrt connect failed as expected:", type(error).__name__)
else:
    print("connected")

import asyncio, ctypes, sqlite3, ssl  # noqa: E401,E402

import aiohttp, nwp500, pydantic  # noqa: E401,E402,F401


async def main() -> None:
    await asyncio.to_thread(sqlite3.connect, ":memory:")


asyncio.run(main())
ssl.create_default_context()
print("sandbox probe ok")
