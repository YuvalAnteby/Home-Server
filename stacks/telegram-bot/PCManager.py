import socket


class PCManager:
    """PC-related helpers."""

    def get_local_ip(self) -> str:
        """Get the local network IP address of the machine."""
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            # Doesn't actually send data, just connects to determine the local IP
            # used for the default route. Google's public DNS is used here.
            s.connect(('8.8.8.8', 80))
            IP = s.getsockname()[0]
        except socket.error:
            IP = '127.0.0.1'
        finally:
            s.close()
        return IP