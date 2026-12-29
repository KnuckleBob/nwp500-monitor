import pytest
from nwp500 import DeviceStatus

from nwp500_monitor import config, db

MAC = "aabbccddeeff"
EMAIL, PASSWORD = "owner@example.test", 'p@ss "w\\ord'


@pytest.fixture
def cfg(tmp_path, monkeypatch):
    monkeypatch.setenv("NWP500_CONFIG_DIR", str(tmp_path / "etc"))
    monkeypatch.setenv("NWP500_STATE_DIR", str(tmp_path / "state"))
    monkeypatch.delenv("CREDENTIALS_DIRECTORY", raising=False)
    (tmp_path / "etc").mkdir()
    (tmp_path / "state").mkdir()
    (tmp_path / "etc/config.toml").write_text('timezone = "America/Los_Angeles"\n')
    return config.load()


@pytest.fixture
def conn(cfg):
    connection = db.connect(cfg.db_path)
    db.migrate(connection)
    yield connection
    connection.close()


def reading(upper=120.0, **more):
    return {"tank_upper_temperature": upper, "tank_lower_temperature": 100.0, "comp_use": 0,
            "current_inst_power": 1.0, "tou_status": 1, "error_code": 0, **more}


def raw_message(**over):
    """A status message as it arrives over MQTT."""
    data = {f.alias or n: 100 for n, f in DeviceStatus.model_fields.items() if n != "mac_address"}
    data.update(temperatureType=1, operationMode=32, dhwOperationSetting=3, errorCode=0, drEventStatus=0,
                tempFormulaType=1, touStatus=2, touOverrideStatus=1, compUse=2, heatUpperUse=0,
                tankUpperTemperature=500, tankLowerTemperature=400)
    data.update(over)
    return {"response": {"status": data}}
