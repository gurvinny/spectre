"""Device role rule, client-evidence gate and MAC group bit (#205). Author: gurvinny"""
import unittest

from _support import frame

from spectre.roles import CLIENT_MIN_DEFAULT, client_min, device_role, is_client_frame, is_group

AP = "00:00:5E:00:53:01"
DEV = "00:00:5E:00:53:10"


class TestRoles(unittest.TestCase):

    def test_role_table(self):
        self.assertEqual(device_role(False, 0, 5), "client")
        self.assertEqual(device_role(False, 99, 5), "client")
        self.assertEqual(device_role(True, 4, 5), "ap")
        self.assertEqual(device_role(True, 5, 5), "both")

    def test_client_frame_gate(self):
        def data(fl):
            return frame(1.0, type="DATA", src=DEV, dst=AP, bssid=AP, fl=fl)
        self.assertTrue(is_client_frame(data(0x01)))
        self.assertTrue(is_client_frame(data(0x41)))   # ToDS + protected
        self.assertFalse(is_client_frame(data(0x02)))  # FromDS: the AP transmits
        self.assertFalse(is_client_frame(data(0x03)))  # WDS / mesh
        self.assertFalse(is_client_frame(data(0x00)))
        self.assertFalse(is_client_frame(frame(1.0, type="DATA", src=DEV, dst=AP)))
        for kind in ("PROBE_REQ", "AUTH", "ASSOC_REQ", "REASSOC_REQ"):
            ev = frame(1.0, type=kind, src=DEV, dst=AP, bssid=AP, fl=0x01)
            self.assertFalse(is_client_frame(ev), kind)

    def test_is_group(self):
        self.assertTrue(is_group("01:00:5E:00:00:01"))
        self.assertTrue(is_group("FF:FF:FF:FF:FF:FF"))
        self.assertTrue(is_group(None))
        self.assertTrue(is_group(""))
        self.assertFalse(is_group("00:00:5E:00:53:10"))
        # Locally administered (bit 1), not group (bit 0).
        self.assertFalse(is_group("36:00:5E:00:53:13"))

    def test_client_min_clamps_bad_settings(self):
        # A cleared Settings field arrives as 0; it must not make every AP a client.
        self.assertEqual(client_min(0), 1)
        self.assertEqual(client_min(-3), 1)
        self.assertEqual(client_min(3), 3)
        self.assertEqual(client_min("4"), 4)
        self.assertEqual(client_min(2.9), 2)
        for bad in (None, "", "x", [], {}):
            self.assertEqual(client_min(bad), CLIENT_MIN_DEFAULT, repr(bad))
        self.assertEqual(CLIENT_MIN_DEFAULT, 5)


if __name__ == "__main__":
    unittest.main()
