import serial
import serial.tools.list_ports


def find_port(candidates):
    """Return the first candidate device path that is currently present, or None."""
    available = {p.device for p in serial.tools.list_ports.comports()}
    for candidate in candidates:
        if candidate in available:
            return candidate
    return None


def open_serial(port, baudrate=115200, timeout=2):
    return serial.Serial(port, baudrate=baudrate, timeout=timeout)
