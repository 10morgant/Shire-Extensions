export interface NetboxDevice {
    id: number;
    name: string | null;
    display: string;
    status: { value: string; label: string };
    role?: { name: string; slug: string };
    site?: { name: string; slug: string };
    primary_ip4?: { address: string } | null;
    serial?: string;
    tags?: { name: string; slug: string }[];
    url: string;
    assignments?: ContactAssignment[];
    device_type?: NetboxDeviceType
    comments?: string
    description?: string
}

export interface NetboxDeviceType {
    id: number;
    url: string;
    display: string;
    model: string;
    device_count: number;
    manufacturer: NetboxDeviceManufacturer;
}

export interface NetboxDeviceManufacturer {
    id: number;
    url: string;
    display: string;
    name: string;
}

export interface ContactAssignment {
    id: number;
    object_type: string;          // "dcim.device"
    object_id: number;            // the device id
    contact: { id: number; name: string; display: string };
    role: { name: string; slug: string } | null;
    priority: { value: string; label: string } | null;
}

export interface DeviceNode {
    id: number
    name: string
    display: string
    url: string
    assignments?: ContactAssignment[]
    device_type?: NetboxDeviceType;
    groupKey?: string;
    comments?: string
    description?: string

}

export interface Page<T> {
    count: number;
    next: string | null;
    previous: string | null;
    results: T[];
}

export type GroupNode = {
    kind: "group";
    key: string;
    label: string;
};

export type TreeNode = GroupNode | DeviceNode;