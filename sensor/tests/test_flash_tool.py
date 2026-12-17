"""Tests for ``firmware/flash.py``, the scripted flash-and-verify tool.

The tool is only worth running if it refuses a board that came up wrong. So
most of these drive the real session code against a fake board that speaks
the firmware's line contract, and make that board misbehave one way at a time:
silent, rejecting, wrong version, wrong band, wrong plan, no boot line.

Author: gurvinny
Project: SPECTRE
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import struct
import sys
import tempfile
import termios
import unittest
from pathlib import Path
import unittest.mock as mock

_PATH = Path(__file__).resolve().parents[2] / "firmware" / "flash.py"
_spec = importlib.util.spec_from_file_location("flash_tool", _PATH)
flash = importlib.util.module_from_spec(_spec)
sys.modules["flash_tool"] = flash
_spec.loader.exec_module(flash)

PREFIX = "<190>ESP32C5 wifi_sniffer: "
ELF = bytes(range(0xA0, 0xC0))           # a made-up 32-byte ELF sha256, hex letters
ELF_HEX = ELF.hex()

DEFAULTS = {
    "2.4GHz": {"band": "2.4GHz", "channels": "1-13", "dwell_ms": 300, "pin": 0,
               "filter": ["mgmt", "data"], "dedup": 0, "ap_info_s": 300},
    "5GHz": {"band": "5GHz", "channels": "36-165", "dwell_ms": 200, "pin": 0,
             "filter": ["mgmt", "data"], "dedup": 0, "ap_info_s": 300},
}


def app_image(version="2.0.0", project="spectre-sniffer", elf=ELF, idf="v5.5.4",
              magic=0xABCD5432, first=0xE9) -> bytes:
    """A minimal app image: header, segment header, esp_app_desc_t, padding."""
    def fixed(s, n):
        return s.encode().ljust(n, b"\0")
    desc = (struct.pack("<II", magic, 0) + b"\0" * 8 + fixed(version, 32)
            + fixed(project, 32) + fixed("12:00:00", 16) + fixed("Jan  1 2026", 16)
            + fixed(idf, 32) + elf)
    header = bytes([first, 3]) + b"\0" * 22
    return header + b"\0" * 8 + desc + b"\0" * 80


def boot_line(band="2.4GHz", ver="2.0.0", sha=ELF_HEX[:9], baud=921600,
              fw="spectre-sniffer", plan=None) -> dict:
    return {"event": "boot", "chip": "ESP32-C5", "mode": "promiscuous",
            **(plan or DEFAULTS[band]), "fw": fw, "ver": ver, "elf_sha": sha,
            "reset": "software", "baud": baud, "caps": ["counters", "cmd"]}


class FakeBoard:
    """Speaks the firmware's command contract over a line queue.

    Misbehaviours are switched on one at a time through keyword arguments.
    """

    def __init__(self, band="2.4GHz", plan=None, ver="2.0.0", sha=ELF_HEX[:9],
                 silent=False, reject=None, ack_band=None, no_boot=False,
                 no_started=False, boot_overrides=None, plan_missing=False,
                 after_start=None):
        self.plan = dict(plan or {**DEFAULTS[band], "channels": "1,6,11"})
        self.ver, self.sha = ver, sha
        self.silent, self.reject, self.ack_band = silent, reject, ack_band
        self.no_boot, self.no_started = no_boot, no_started
        self.boot_overrides = boot_overrides or {}
        self.plan_missing = plan_missing
        self.after_start = after_start or []
        self.queue: list[str] = []
        self.sent: list[dict] = []
        self.now = 0.0

    def clock(self):
        return self.now

    def emit(self, obj):
        self.queue.append(PREFIX + json.dumps(obj, separators=(",", ":")))

    def frame(self):
        self.emit({"seq": 1, "uptime_ms": 5, "ch": 1, "rssi": -50, "type": "BEACON"})

    def readline(self, timeout):
        if self.queue:
            return self.queue.pop(0)
        self.now += timeout
        return None

    def send(self, obj):
        self.sent.append(obj)
        if self.silent:
            return
        name = obj["cmd"]
        ack = {"event": "cmd_ack", "cmd": name, "id": obj.get("id"), "ok": True}
        if self.reject == name:
            ack.update(ok=False, err="bad band")
        elif name == "set" and "band" in obj:
            if obj["band"] != self.plan["band"]:
                self.plan = dict(DEFAULTS[obj["band"]])
        elif name == "reset_config":
            self.plan = dict(DEFAULTS[self.plan["band"]])
        config = dict(self.plan)
        if self.ack_band:
            config["band"] = self.ack_band
        if not (self.plan_missing and name == "reset_config"):
            ack["config"] = config
        self.frame()
        # an ack for someone else's command must not be taken for ours
        self.emit({"event": "cmd_ack", "cmd": name, "id": "other", "ok": True,
                   "config": {"band": "nope"}})
        self.emit(ack)
        if name == "reboot" and ack["ok"]:
            self.frame()
            if not self.no_boot:
                line = boot_line(self.plan["band"], self.ver, self.sha, plan=self.plan)
                line.update(self.boot_overrides)
                self.emit(line)
            if not self.no_started:
                self.emit({"event": "sniffer_started", "ch": 1})
                self.queue.extend(self.after_start)


def desc(**kw):
    return flash.read_app_desc(app_image(**kw))


class AppDescTests(unittest.TestCase):
    def test_reads_version_project_idf_and_full_elf_sha(self):
        d = desc()
        self.assertEqual((d.version, d.project, d.idf), ("2.0.0", "spectre-sniffer", "v5.5.4"))
        self.assertEqual(d.elf_sha256, ELF_HEX)

    def test_rejects_a_file_that_is_not_an_app_image(self):
        with self.assertRaisesRegex(flash.FlashError, "not an ESP app image"):
            flash.read_app_desc(app_image(first=0x7F))
        with self.assertRaisesRegex(flash.FlashError, "not an ESP app image"):
            flash.read_app_desc(app_image()[:100])

    def test_rejects_an_image_without_a_descriptor(self):
        with self.assertRaisesRegex(flash.FlashError, "descriptor"):
            flash.read_app_desc(app_image(magic=0x12345678))


class FlashArgsTests(unittest.TestCase):
    IDF = ("--flash_mode dio --flash_freq 80m --flash_size 4MB\n"
           "0x2000 bootloader/bootloader.bin\n"
           "0x10000 spectre-sniffer.bin\n"
           "0x8000 partition_table/partition-table.bin\n")

    def test_options_use_esptool5_dashes_and_parts_keep_order(self):
        opts, parts = flash.parse_flash_args(self.IDF)
        self.assertEqual(opts, ["--flash-mode", "dio", "--flash-freq", "80m",
                                "--flash-size", "4MB"])
        self.assertEqual(parts, [("0x2000", "bootloader/bootloader.bin"),
                                 ("0x10000", "spectre-sniffer.bin"),
                                 ("0x8000", "partition_table/partition-table.bin")])

    def test_values_keep_their_underscores(self):
        opts, _ = flash.parse_flash_args("--flash_mode keep_me\n0x0 a.bin\n")
        self.assertEqual(opts, ["--flash-mode", "keep_me"])

    def test_unknown_lines_and_empty_lists_fail(self):
        with self.assertRaisesRegex(flash.FlashError, "unexpected"):
            flash.parse_flash_args("0x2000\n")
        with self.assertRaisesRegex(flash.FlashError, "no images"):
            flash.parse_flash_args("--flash_mode dio\n\n")


class LoadImageTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self._tmp.name)
        (self.dir / "bootloader").mkdir()
        (self.dir / "partition_table").mkdir()
        (self.dir / "bootloader" / "bootloader.bin").write_bytes(b"boot")
        (self.dir / "partition_table" / "partition-table.bin").write_bytes(b"pt")
        (self.dir / "spectre-sniffer.bin").write_bytes(app_image())
        (self.dir / "flash_args").write_text(FlashArgsTests.IDF)

    def tearDown(self):
        self._tmp.cleanup()

    def sums(self, **override):
        lines = []
        for rel in ("spectre-sniffer.bin", "bootloader/bootloader.bin",
                    "partition_table/partition-table.bin"):
            digest = override.get(rel) or hashlib.sha256((self.dir / rel).read_bytes()).hexdigest()
            lines.append(f"{digest}  {rel}")
        (self.dir / "SHA256SUMS").write_text("\n".join(lines) + "\n")

    def test_loads_descriptor_and_hashes_every_part(self):
        img = flash.load_image(self.dir)
        self.assertEqual(img.desc.version, "2.0.0")
        self.assertEqual(img.sha256["bootloader/bootloader.bin"],
                         hashlib.sha256(b"boot").hexdigest())
        self.assertEqual(len(img.sha256), 3)

    def test_matching_sha256sums_pass(self):
        self.sums()
        self.assertEqual(flash.load_image(self.dir).desc.version, "2.0.0")

    def test_a_tampered_part_fails_sha256sums(self):
        self.sums(**{"partition_table/partition-table.bin": "0" * 64})
        with self.assertRaisesRegex(flash.FlashError, "partition-table.bin does not match"):
            flash.load_image(self.dir)

    def test_binary_mode_sums_are_checked_too(self):
        (self.dir / "SHA256SUMS").write_text(f"{'0' * 64} *spectre-sniffer.bin\n")
        with self.assertRaisesRegex(flash.FlashError, "spectre-sniffer.bin does not match"):
            flash.load_image(self.dir)

    def test_missing_build_or_part_fails(self):
        with self.assertRaisesRegex(flash.FlashError, "build the firmware"):
            flash.load_image(self.dir / "nope")
        (self.dir / "bootloader" / "bootloader.bin").unlink()
        with self.assertRaisesRegex(flash.FlashError, "bootloader.bin not found"):
            flash.load_image(self.dir)

    def test_flash_args_without_the_app_fails(self):
        (self.dir / "flash_args").write_text("0x2000 bootloader/bootloader.bin\n")
        with self.assertRaisesRegex(flash.FlashError, "does not list"):
            flash.load_image(self.dir)

    def test_another_projects_image_is_refused(self):
        (self.dir / "spectre-sniffer.bin").write_bytes(app_image(project="hello_world"))
        with self.assertRaisesRegex(flash.FlashError, "hello_world"):
            flash.load_image(self.dir)

    def test_stub_follows_flasher_args_json(self):
        self.assertTrue(flash.load_image(self.dir).stub)
        self.assertNotIn("--no-stub", flash.esptool_argv("p", flash.load_image(self.dir)))
        extra = self.dir / "flasher_args.json"
        extra.write_text(json.dumps({"extra_esptool_args": {"chip": "esp32c5", "stub": False}}))
        argv = flash.esptool_argv("p", flash.load_image(self.dir))
        self.assertLess(argv.index("--no-stub"), argv.index("write-flash"))
        extra.write_text(json.dumps({"extra_esptool_args": {"chip": "esp32c5", "stub": True}}))
        self.assertNotIn("--no-stub", flash.esptool_argv("p", flash.load_image(self.dir)))

    def test_esptool_command_line(self):
        img = flash.load_image(self.dir)
        argv = flash.esptool_argv("/dev/ttyUSB1", img)
        self.assertEqual(argv[:4], ["uvx", "--from", "esptool==5.6.0", "esptool"])
        self.assertEqual(argv[argv.index("--chip") + 1], "esp32c5")
        self.assertEqual(argv[argv.index("--port") + 1], "/dev/ttyUSB1")
        self.assertEqual(argv[argv.index("--baud") + 1], "460800")
        self.assertEqual(argv[argv.index("--before") + 1], "default-reset")
        self.assertEqual(argv[argv.index("--after") + 1], "hard-reset")
        tail = argv[argv.index("write-flash") + 1:]
        self.assertEqual(tail[:6], ["--flash-mode", "dio", "--flash-freq", "80m",
                                    "--flash-size", "4MB"])
        self.assertEqual(tail[6:], ["0x2000", str(self.dir / "bootloader/bootloader.bin"),
                                    "0x10000", str(self.dir / "spectre-sniffer.bin"),
                                    "0x8000",
                                    str(self.dir / "partition_table/partition-table.bin")])


class ParseLineTests(unittest.TestCase):
    def test_event_and_frame_lines_parse(self):
        self.assertEqual(flash.parse_line(PREFIX + '{"event":"boot","ver":"2.0.0"}\r'),
                         {"event": "boot", "ver": "2.0.0"})
        self.assertEqual(flash.parse_line(PREFIX + '{"seq":3}')["seq"], 3)

    def test_noise_is_ignored(self):
        for text in ("", "ESP-ROM:esp32c5-20240829", PREFIX + "{broken",
                     PREFIX + "[1,2]", '{"event":"boot"}'):
            self.assertIsNone(flash.parse_line(text), text)


class CheckBootTests(unittest.TestCase):
    def setUp(self):
        self.d = desc()
        self.plan = DEFAULTS["5GHz"]

    def check(self, **boot):
        return flash.check_boot({**boot_line("5GHz"), **boot}, self.d, "5GHz", self.plan)

    def test_matching_boot_passes(self):
        self.assertEqual(self.check(), [])

    def test_full_or_uppercase_sha_prefix_passes(self):
        self.assertEqual(self.check(elf_sha=ELF_HEX[:16]), [])
        self.assertEqual(self.check(elf_sha=ELF_HEX[:9].upper()), [])

    def test_each_mismatch_is_reported(self):
        cases = {"fw": ("fw", "wifi_sniffer"), "version": ("ver", "1.9.0"),
                 "band": ("band", "2.4GHz"), "baud": ("baud", 115200),
                 "dwell_ms": ("dwell_ms", 300), "channels": ("channels", "36,40"),
                 "not the flashed image": ("elf_sha", "deadbeef0")}
        for word, (key, value) in cases.items():
            problems = self.check(**{key: value})
            self.assertEqual(len(problems), 1, (key, problems))
            self.assertIn(word, problems[0])

    def test_a_near_miss_sha_is_not_the_image(self):
        near = ELF_HEX[:8] + ("0" if ELF_HEX[8] != "0" else "1")
        self.assertIn("not the flashed image", self.check(elf_sha=near)[0])

    def test_short_or_missing_sha_proves_nothing(self):
        self.assertIn("too short", self.check(elf_sha=ELF_HEX[:7])[0])
        boot = boot_line("5GHz")
        del boot["elf_sha"]
        self.assertIn("too short", flash.check_boot(boot, self.d, "5GHz", self.plan)[0])

    def test_old_firmware_boot_line_fails_everything_it_lacks(self):
        old = {"event": "boot", "chip": "ESP32-C5", "band": "5GHz", "channels": "36-165"}
        problems = flash.check_boot(old, self.d, "5GHz", self.plan)
        self.assertGreaterEqual(len(problems), 5)


class UsbLinkTests(unittest.TestCase):
    """2.1.0 on the native USB-Serial-JTAG port."""

    def test_the_boot_must_name_the_link_asked_for(self):
        d, plan = desc(), DEFAULTS["5GHz"]
        usb = {**boot_line("5GHz"), "link": "usb"}
        self.assertEqual(flash.check_boot(usb, d, "5GHz", plan, link="usb"), [])
        self.assertEqual(flash.check_boot(usb, d, "5GHz", plan), [])     # UART: not asked
        problems = flash.check_boot(boot_line("5GHz"), d, "5GHz", plan, link="usb")
        self.assertEqual(problems, ["link is None, expected 'usb'"])
        problems = flash.check_boot({**usb, "link": "uart"}, d, "5GHz", plan, link="usb")
        self.assertEqual(problems, ["link is 'uart', expected 'usb'"])

    def test_esptool_resets_a_usb_port_the_usb_way(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        build = Path(tmp.name)
        (build / "spectre-sniffer.bin").write_bytes(app_image())
        (build / "flash_args").write_text("--flash_mode dio\n0x10000 spectre-sniffer.bin\n")
        img = flash.load_image(build)
        argv = flash.esptool_argv("/dev/ttyACM0", img, usb=True)
        self.assertEqual(argv[argv.index("--before") + 1], "usb-reset")
        self.assertEqual(argv[argv.index("--after") + 1], "hard-reset")
        argv = flash.esptool_argv("/dev/ttyUSB0", img)
        self.assertEqual(argv[argv.index("--before") + 1], "default-reset")

    def sysfs(self, path, ids):
        """A sysfs tree for *path*'s device number shaped like the kernel's:
        dev/char/M:m -> .../1-4/1-4:1.0/tty/ttyACM0, whose device is 1-4:1.0."""
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        usbdev = root / "devices" / "usb1" / "1-4"
        tty = usbdev / "1-4:1.0" / "tty" / "ttyACM0"
        tty.mkdir(parents=True)
        (tty / "device").symlink_to("../..")
        (usbdev / "idVendor").write_text(ids[0] + "\n")
        (usbdev / "idProduct").write_text(ids[1] + "\n")
        st = os.stat(path)
        (root / "dev" / "char").mkdir(parents=True)
        (root / "dev" / "char" / f"{os.major(st.st_rdev)}:{os.minor(st.st_rdev)}").symlink_to(tty)
        return root

    def pty(self):
        master, slave = os.openpty()
        self.addCleanup(os.close, master)
        self.addCleanup(os.close, slave)
        return master, slave

    def test_a_usb_port_is_known_by_its_ids_under_any_name(self):
        _, slave = self.pty()
        name = os.ttyname(slave)
        self.assertTrue(flash.usb_port(name, self.sysfs(name, ("303a", "1001"))))
        link = Path(tempfile.mkdtemp()) / "BOARD"
        self.addCleanup(lambda: (link.unlink(), link.parent.rmdir()))
        link.symlink_to(name)                       # a by-id style name
        self.assertTrue(flash.usb_port(str(link), self.sysfs(name, ("303a", "1001"))))

    def test_a_uart_bridge_or_a_non_device_is_not_a_usb_port(self):
        _, slave = self.pty()
        name = os.ttyname(slave)
        self.assertFalse(flash.usb_port(name, self.sysfs(name, ("1a86", "7523"))))   # CH340
        self.assertFalse(flash.usb_port(name, self.sysfs(name, ("1a86", "1001"))))   # vendor
        self.assertFalse(flash.usb_port(name, Path(tempfile.mkdtemp())))  # no sysfs entry
        with tempfile.NamedTemporaryFile() as f:                 # a zero-byte file
            # even with sysfs answering for its (0:0) device number
            self.assertFalse(flash.usb_port(f.name, self.sysfs(f.name, ("303a", "1001"))))
        self.assertFalse(flash.usb_port("/nonexistent/ttyACM9"))

    def test_wait_open_retries_until_the_port_is_back(self):
        t = [0.0]
        gone = FileNotFoundError(2, "No such file or directory")
        with mock.patch.object(flash, "open_port", side_effect=[gone, gone, 42]) as op:
            fd = flash.wait_open("/dev/ttyACM0", 921600, 5.0, clock=lambda: t[0],
                                 sleep=lambda d: t.__setitem__(0, t[0] + d))
        self.assertEqual((fd, op.call_count), (42, 3))

    def test_wait_open_gives_up_at_the_timeout(self):
        t = [0.0]
        gone = FileNotFoundError(2, "No such file or directory")
        # a bounded supply: a wait that never gives up runs out and fails
        with mock.patch.object(flash, "open_port", side_effect=[gone] * 20) as op:
            with self.assertRaises(FileNotFoundError):
                flash.wait_open("/dev/ttyACM0", 921600, 1.0, clock=lambda: t[0],
                                sleep=lambda d: t.__setitem__(0, t[0] + d))
        self.assertEqual(op.call_count, 6)          # t = 0, 0.2 ... 1.0

    def test_a_hung_up_port_is_reopened_and_a_half_line_dropped(self):
        import tty
        m1, s1 = os.openpty()
        m2, s2 = self.pty()
        for fd in (s1, s2):
            tty.setraw(fd)
        link = flash.SerialLink(s1, reopen=lambda timeout: s2)
        os.write(m1, b'{"event":"bo')
        self.assertIsNone(link.readline(0.05))
        os.close(m1)                                # the board resets
        os.write(m2, b"fresh\n")
        self.assertEqual(link.readline(1.0), "fresh")
        self.assertEqual((link.fd, link.reopens), (s2, 1))

    def test_without_reopen_a_hangup_ends_the_read(self):
        import tty
        m1, s1 = os.openpty()
        tty.setraw(s1)
        link = flash.SerialLink(s1)
        os.close(m1)
        self.assertIsNone(link.readline(1.0))
        os.close(s1)

    def test_a_port_that_never_comes_back_ends_the_read(self):
        import tty
        m1, s1 = os.openpty()
        tty.setraw(s1)

        def gone(timeout):
            raise FileNotFoundError(2, "No such file or directory")
        link = flash.SerialLink(s1, reopen=gone)
        os.close(m1)
        self.assertIsNone(link.readline(1.0))


class SessionTests(unittest.TestCase):
    def run_board(self, board, band="2.4GHz", **kw):
        return flash.configure_and_verify(board, desc(), band, **kw)

    def test_good_board_is_set_reset_rebooted_and_verified(self):
        board = FakeBoard()
        result = self.run_board(board)
        self.assertEqual([c["cmd"] for c in board.sent], ["set", "reset_config", "reboot"])
        self.assertEqual(board.sent[0]["band"], "2.4GHz")
        self.assertEqual(len({c["id"] for c in board.sent}), 3)
        self.assertEqual(result["plan"], DEFAULTS["2.4GHz"])
        self.assertEqual(result["band"], "2.4GHz")

    def test_band_switch_to_5ghz(self):
        result = self.run_board(FakeBoard(), band="5GHz")
        self.assertEqual(result["plan"]["channels"], "36-165")

    def test_keep_config_skips_the_reset(self):
        board = FakeBoard()
        result = self.run_board(board, keep_config=True)
        self.assertEqual([c["cmd"] for c in board.sent], ["set", "reboot"])
        self.assertEqual(result["plan"]["channels"], "1,6,11")

    def test_settle_window_passes_before_the_first_command(self):
        board = FakeBoard()
        self.run_board(board, settle=1.5, soak_s=0)   # the soak would add clock time
        self.assertGreaterEqual(board.now, 1.5)

    def test_unknown_band_is_refused_before_talking(self):
        board = FakeBoard()
        with self.assertRaisesRegex(flash.FlashError, "band must be"):
            self.run_board(board, band="6GHz")
        self.assertEqual(board.sent, [])

    def test_failures(self):
        cases = [
            ("no ack for set", dict(silent=True)),
            ("set rejected", dict(reject="set")),
            ("reset_config rejected", dict(reject="reset_config")),
            ("reboot rejected", dict(reject="reboot")),
            ("acknowledged band", dict(ack_band="5GHz")),
            ("did not report its plan", dict(plan_missing=True)),
            ("no boot line", dict(no_boot=True)),
            ("sniffer never started", dict(no_started=True)),
            ("version is '1.9.0'", dict(ver="1.9.0")),
            ("not the flashed image", dict(sha="ffffffffff")),
            ("band is '5GHz'", dict(boot_overrides={"band": "5GHz"})),
            ("dwell_ms is 250", dict(boot_overrides={"dwell_ms": 250})),
        ]
        for message, kw in cases:
            with self.subTest(message):
                with self.assertRaises(flash.FlashError) as ctx:
                    self.run_board(FakeBoard(**kw))
                self.assertIn(message, str(ctx.exception))

    def test_a_silent_board_times_out_instead_of_hanging(self):
        board = FakeBoard(silent=True)
        with self.assertRaises(flash.FlashError):
            self.run_board(board, settle=0.5)
        self.assertAlmostEqual(board.now, 0.5 + flash.ACK_TIMEOUT_S)


def frame_line(seq):
    return PREFIX + json.dumps({"seq": seq, "uptime_ms": 9, "ch": 1, "rssi": -40,
                                "type": "BEACON"}, separators=(",", ":"))


SPLICED = (PREFIX + '{"seq":4,"uptime_ms":9,"ch":1,"rssi":-40,"type":"BEAE (2139) wifi:failed '
           "to post WiFi event=43 ret=259\r")


class SoakTests(unittest.TestCase):
    def run_board(self, lines, **kw):
        return flash.configure_and_verify(FakeBoard(after_start=lines), desc(), "2.4GHz", **kw)

    def test_clean_stream_is_counted(self):
        lines = [frame_line(n) for n in range(1, 6)]
        lines[2:2] = ["", PREFIX + '{"event":"telemetry","rx_total":2}']   # blanks and events are fine
        soak = self.run_board(lines)["soak"]
        self.assertEqual((soak["lines"], soak["frames"], soak["bad_lines"], soak["seq_gaps"]),
                         (6, 5, 0, 0))

    def test_a_spliced_log_line_fails(self):
        lines = [frame_line(3), SPLICED, 'BEACON"}', frame_line(5)]
        with self.assertRaisesRegex(flash.FlashError, "2 unparseable lines, 1 seq gaps"):
            self.run_board(lines)

    def test_a_seq_skip_fails(self):
        with self.assertRaisesRegex(flash.FlashError, "0 unparseable lines, 1 seq gaps"):
            self.run_board([frame_line(1), frame_line(2), frame_line(4)])

    def test_soak_zero_skips_the_check(self):
        result = self.run_board([SPLICED], soak_s=0)
        self.assertNotIn("soak", result)

    def test_soak_stops_at_its_deadline(self):
        board = FakeBoard(after_start=[frame_line(1)])
        start = board.now
        flash.configure_and_verify(board, desc(), "2.4GHz", settle=0, soak_s=4)
        self.assertLessEqual(board.now - start, 4 + flash.BOOT_TIMEOUT_S)
        self.assertGreaterEqual(board.now - start, 4)


class PortTests(unittest.TestCase):
    def setUp(self):
        self.master, self.slave = os.openpty()

    def tearDown(self):
        for fd in (self.master, self.slave):
            try:
                os.close(fd)
            except OSError:
                pass  # the test may have closed it already

    def test_open_port_takes_another_baud(self):
        with mock.patch.object(flash.fcntl, "ioctl"):
            fd = flash.open_port(os.ttyname(self.slave), 460800)
        try:
            attrs = termios.tcgetattr(fd)
            self.assertEqual((attrs[4], attrs[5]), (termios.B460800, termios.B460800))
        finally:
            os.close(fd)

    def test_open_port_is_raw_at_the_app_baud_and_clears_dtr_rts_twice(self):
        with mock.patch.object(flash.fcntl, "ioctl") as ioctl:
            fd = flash.open_port(os.ttyname(self.slave))
        try:
            attrs = termios.tcgetattr(fd)
            self.assertEqual((attrs[4], attrs[5]), (termios.B921600, termios.B921600))
            self.assertEqual(attrs[3] & termios.ICANON, 0)
            self.assertIs(os.get_blocking(fd), False)
            bits = struct.pack("I", 0x002 | 0x004)
            self.assertEqual([c.args[1:] for c in ioctl.call_args_list],
                             [(0x5417, bits), (0x5417, bits)])
        finally:
            os.close(fd)

    def test_open_port_closes_the_fd_when_setup_fails(self):
        before = set(os.listdir("/proc/self/fd"))
        with mock.patch.object(flash.fcntl, "ioctl", side_effect=OSError("no modem lines")):
            with self.assertRaises(OSError):
                flash.open_port(os.ttyname(self.slave))
        self.assertEqual(set(os.listdir("/proc/self/fd")), before)

    def test_link_reads_lines_across_chunks_and_times_out(self):
        import tty
        tty.setraw(self.slave)
        link = flash.SerialLink(self.slave)
        os.write(self.master, b'first\r\nsec')
        self.assertEqual(link.readline(1.0), "first")
        self.assertIsNone(link.readline(0.05))
        os.write(self.master, b"ond\nthird\n")
        self.assertEqual(link.readline(1.0), "second")
        self.assertEqual(link.readline(1.0), "third")

    def test_link_sends_compact_json_lines(self):
        import tty
        tty.setraw(self.slave)
        link = flash.SerialLink(self.slave)
        link.send({"cmd": "set", "band": "5GHz", "id": "x"})
        self.assertEqual(os.read(self.master, 100), b'{"cmd":"set","band":"5GHz","id":"x"}\n')


class MainTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        build = Path(self._tmp.name)
        (build / "spectre-sniffer.bin").write_bytes(app_image())
        (build / "flash_args").write_text("--flash_mode dio\n0x10000 spectre-sniffer.bin\n")
        self.build = build
        self.board = FakeBoard()
        patches = [
            mock.patch.object(flash, "open_port", return_value=99),
            mock.patch.object(flash, "SerialLink", return_value=self.board),
            mock.patch.object(flash.os, "close"),
            mock.patch.object(flash.subprocess, "run"),
            mock.patch.object(flash, "usb_port", return_value=False),
        ]
        self.open_port, _, self.close, self.esptool, self.usb = [p.start() for p in patches]
        for p in patches:
            self.addCleanup(p.stop)
        self.addCleanup(self._tmp.cleanup)

    def main(self, *extra):
        args = ["--port", "/dev/ttyUSB0", "--band", "2.4GHz", "--build", str(self.build), *extra]
        with mock.patch("sys.stdout") as out, mock.patch("sys.stderr") as err:
            code = flash.main(args)
        self.err = err
        printed = "".join(c.args[0] for c in out.write.call_args_list)
        errors = "".join(c.args[0] for c in err.write.call_args_list)
        return code, printed, errors

    def test_flashes_then_verifies_and_prints_the_report(self):
        code, printed, _ = self.main()
        self.assertEqual(code, 0)
        argv = self.esptool.call_args.args[0]
        self.assertIn("write-flash", argv)
        self.assertTrue(self.esptool.call_args.kwargs.get("check"))
        # esptool's progress must not land in the JSON report on stdout
        self.assertIs(self.esptool.call_args.kwargs.get("stdout"), self.err)
        self.open_port.assert_called_once_with("/dev/ttyUSB0", 921600)
        self.close.assert_called_once_with(99)
        rep = json.loads(printed)
        self.assertEqual((rep["flashed"], rep["version"], rep["band"]), (True, "2.0.0", "2.4GHz"))
        self.assertEqual(rep["elf_sha256"], ELF_HEX)
        self.assertEqual(rep["image_sha256"]["spectre-sniffer.bin"],
                         hashlib.sha256(app_image()).hexdigest())

    def test_a_usb_port_waits_for_the_port_and_checks_the_link(self):
        self.usb.return_value = True
        self.board = FakeBoard(boot_overrides={"link": "usb"})
        self.board.fd = 77                      # the fd after the last reopen
        with mock.patch.object(flash, "SerialLink", return_value=self.board) as sl, \
                mock.patch.object(flash, "wait_open", return_value=55) as wo:
            code, printed, _ = self.main()
        self.assertEqual(code, 0)
        argv = self.esptool.call_args.args[0]
        self.assertEqual(argv[argv.index("--before") + 1], "usb-reset")
        wo.assert_called_once_with("/dev/ttyUSB0", 921600, flash.REOPEN_TIMEOUT_S)
        self.open_port.assert_not_called()
        self.assertEqual(sl.call_args.args, (55,))
        self.assertIsNotNone(sl.call_args.kwargs["reopen"])
        self.close.assert_called_once_with(77)
        self.assertEqual(json.loads(printed)["link"], "usb")

    def test_a_usb_board_that_boots_on_uart_fails(self):
        self.usb.return_value = True
        self.board.fd = 55
        with mock.patch.object(flash, "wait_open", return_value=55):
            code, _, errors = self.main("--verify-only")
        self.assertEqual(code, 1)
        self.assertIn("link is None, expected 'usb'", errors)

    def test_baud_flag_sets_the_port_and_the_boot_check(self):
        self.board = FakeBoard(boot_overrides={"baud": 460800})
        with mock.patch.object(flash, "SerialLink", return_value=self.board):
            code, printed, _ = self.main("--verify-only", "--baud", "460800")
        self.assertEqual(code, 0)
        self.open_port.assert_called_once_with("/dev/ttyUSB0", 460800)
        self.assertEqual(json.loads(printed)["baud"], 460800)

    def test_a_board_at_another_baud_fails_the_default_check(self):
        self.board = FakeBoard(boot_overrides={"baud": 460800})
        with mock.patch.object(flash, "SerialLink", return_value=self.board):
            code, _, errors = self.main("--verify-only")
        self.assertEqual(code, 1)
        self.assertIn("baud is 460800, expected 921600", errors)

    def test_esptool_still_flashes_at_460800(self):
        self.main()
        argv = self.esptool.call_args.args[0]
        self.assertEqual(argv[argv.index("--baud") + 1], "460800")

    def test_verify_only_never_runs_esptool(self):
        code, printed, _ = self.main("--verify-only")
        self.assertEqual(code, 0)
        self.esptool.assert_not_called()
        self.assertFalse(json.loads(printed)["flashed"])

    def test_failed_flash_never_opens_the_port(self):
        self.esptool.side_effect = flash.subprocess.CalledProcessError(2, "esptool")
        code, printed, errors = self.main()
        self.assertEqual((code, printed), (1, ""))
        self.assertIn("FAILED", errors)
        self.open_port.assert_not_called()

    def test_a_wrong_boot_fails_and_still_closes_the_port(self):
        self.board.ver = "1.9.0"
        code, printed, errors = self.main()
        self.assertEqual((code, printed), (1, ""))
        self.assertIn("version is '1.9.0'", errors)
        self.close.assert_called_once_with(99)

    def test_soak_is_passed_through(self):
        self.board.after_start = [frame_line(1), frame_line(3)]
        code, _, errors = self.main()
        self.assertEqual(code, 1)
        self.assertIn("seq gaps", errors)
        code, printed, _ = self.main("--soak", "0")
        self.assertEqual(code, 0)
        self.assertNotIn("soak", json.loads(printed))

    def test_keep_config_is_passed_through(self):
        code, printed, _ = self.main("--keep-config")
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(printed)["plan"]["channels"], "1,6,11")


class FirmwareRateTests(unittest.TestCase):
    """The tool, the simulator and the firmware source agree on the line rate.

    ESP-IDF ignores ``CONFIG_ESP_CONSOLE_UART_BAUDRATE`` unless the console is
    a custom UART, so a rate taken from it builds silently at 115200. The rate
    is a literal in the firmware, and this keeps the copies in step with it.
    """

    SRC = _PATH.parent / "spectre-sniffer" / "main" / "app_main.c"

    def firmware_rate(self):
        import re
        m = re.search(r"^#define UART_BAUD +(\d+)\b", self.SRC.read_text(), re.M)
        self.assertIsNotNone(m, "UART_BAUD must be a number in app_main.c")
        return int(m.group(1))

    def test_firmware_rate_is_the_tool_default(self):
        self.assertEqual(self.firmware_rate(), flash.APP_BAUD)

    def test_simulator_speaks_the_firmware_rate(self):
        from spectre.sim import generate
        self.assertEqual(generate.BAUD, self.firmware_rate())


if __name__ == "__main__":
    unittest.main()
