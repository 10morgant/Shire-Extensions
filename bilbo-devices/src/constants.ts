export const DEVICE_IDS: Record<string, string> = {
    "sim-local": "10001",
    "system-rev-a": "10002",
    "system-rev-b": "10003",
    "sensor-board": "12345",
    "firmware-devkit": "10005",
};

export const DEVICES = Object.keys(DEVICE_IDS);


export const DEVICE_URL_TEMPLATE = "https://demo.netbox.dev/dcim/devices/{id}/";

export const DEVICE_MINE_COLOUR = "charts.orange";
export const DEVICE_OTHER_COLOUR = "charts.red";
export const DEVICE_INACTIVE_COLOUR = "charts.green";