"""Device role rule, client-evidence gate, threshold clamp (#205); MAC group bit,
association direction, association expiry setting (#206). Author: gurvinny"""
import unittest

from _support import frame

from spectre.roles import (ASSOC_EXPIRY_DEFAULT, CLIENT_MIN_DEFAULT, INFERRED_MIN_DEFAULT,
                           INFERRED_WINDOW_DEFAULT, assoc_expiry, association, client_min,
                           device_role, inferred_min, inferred_window, is_client_frame,
                           is_group)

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

    def test_is_group(self):
        self.assertTrue(is_group("01:00:5E:00:00:01"))
        self.assertTrue(is_group("FF:FF:FF:FF:FF:FF"))
        self.assertTrue(is_group(None))
        self.assertTrue(is_group(""))
        self.assertTrue(is_group("zz:00"))
        self.assertFalse(is_group("00:00:5E:00:53:10"))
        # Locally administered (bit 1), not group (bit 0).
        self.assertFalse(is_group("36:00:5E:00:53:13"))

    def test_association_direction(self):
        def data(fl, src=DEV, dst=AP, bssid=AP, kind="DATA"):
            return frame(1.0, type=kind, src=src, dst=dst, bssid=bssid, fl=fl)
        self.assertEqual(association(data(0x01)), (DEV, AP))                  # ToDS
        self.assertEqual(association(data(0x41)), (DEV, AP))                  # + protected
        self.assertEqual(association(data(0x02, src=AP, dst=DEV)), (DEV, AP))  # FromDS
        self.assertIsNone(association(data(0x02, src=AP, dst="01:00:5E:00:00:FB")))
        self.assertIsNone(association(data(0x02, src=AP, dst="FF:FF:FF:FF:FF:FF")))
        self.assertIsNone(association(data(0x03)))                            # WDS / mesh
        self.assertIsNone(association(data(0x00)))
        self.assertIsNone(association(data(0x01, bssid="FF:FF:FF:FF:FF:FF")))
        self.assertIsNone(association(frame(1.0, type="DATA", src=DEV, dst=AP)))  # no fl
        self.assertIsNone(association(frame(1.0, type="DATA", src=DEV, dst=AP, fl=0x01)))
        for kind in ("DEAUTH", "DISASSOC", "AUTH", "ASSOC_REQ", "PROBE_REQ"):
            self.assertIsNone(association(data(0x01, kind=kind)), kind)
            self.assertIsNone(association(data(0x02, src=AP, dst=DEV, kind=kind)), kind)

    def test_assoc_expiry_reads_bad_settings_as_default(self):
        self.assertEqual(assoc_expiry(10), 10.0)
        self.assertEqual(assoc_expiry("12.5"), 12.5)
        self.assertEqual(assoc_expiry(0), 0.0)
        for bad in (None, "", "x", [], {}, -1, float("nan"), float("inf"), "inf"):
            self.assertEqual(assoc_expiry(bad), ASSOC_EXPIRY_DEFAULT, repr(bad))
        self.assertEqual(ASSOC_EXPIRY_DEFAULT, 300.0)

    def test_inferred_settings_read_bad_as_default(self):
        """Inferred-AP settings (#207): a bad value never makes one frame an AP."""
        self.assertEqual(inferred_min(3), 3)
        self.assertEqual(inferred_min("7"), 7)
        self.assertEqual(inferred_window(30), 30.0)
        self.assertEqual(inferred_window("0.5"), 0.5)
        for bad in (None, "", "x", [], 0, -1, float("nan"), float("inf")):
            self.assertEqual(inferred_min(bad), INFERRED_MIN_DEFAULT, repr(bad))
            self.assertEqual(inferred_window(bad), INFERRED_WINDOW_DEFAULT, repr(bad))
        self.assertEqual((INFERRED_MIN_DEFAULT, INFERRED_WINDOW_DEFAULT), (5, 60.0))


if __name__ == "__main__":
    unittest.main()
