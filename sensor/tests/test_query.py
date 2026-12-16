"""Search query parsing: MAC lists versus free text, and the FTS5 expression.
Author: gurvinny"""
import re
import unittest

from spectre.query import MAX_MACS, MAX_TEXT, Query, fts_expression, parse_query


class TestParse(unittest.TestCase):

    def test_list_separators(self):
        q = parse_query("AA:BB:CC:DD:EE:FF, 11-22-33-44-55-66\n112233445577;x")
        self.assertEqual(q.macs, ("aabbccddeeff", "112233445566", "112233445577"))
        self.assertEqual(q.text, ("x",))

    def test_messy_paste(self):
        q = parse_query("MAC:\tAA:BB:CC:DD:EE:FF,\r\n aa-bb-cc-dd-ee-00 ,")
        self.assertEqual(q.macs, ("aabbccddeeff", "aabbccddee00"))
        self.assertEqual(q.text, ())

    def test_wrapped_macs(self):
        # JSON/CSV from a Wazuh alert, key=value logs, labels and brackets.
        q = parse_query('"aa:bb:cc:dd:ee:01", \'AA-BB-CC-DD-EE-02\' src=aa:bb:cc:dd:ee:03 '
                        'MAC:aa:bb:cc:dd:ee:04 (aa:bb:cc:dd:ee:05) [aabbccddee06] {"mac":"aa:bb:cc:dd:ee:07"}')
        self.assertEqual(q.macs, tuple(f"aabbccddee0{i}" for i in range(1, 8)))
        self.assertEqual(q.text, ())
        self.assertEqual(parse_query('"aa:bb:cc"').macs, ("aabbcc",))
        # Dotted and hyphenated labels, as tshark fields and log keys write them.
        self.assertEqual(parse_query("wlan.sa=aa:bb:cc:dd:ee:08 mac-address:AA-BB-CC-DD-EE-09").macs,
                         ("aabbccddee08", "aabbccddee09"))
        # Hex inside a longer word is not pulled out as a MAC.
        self.assertEqual(parse_query("x0aa:bb:cc:dd:ee:ff").macs, ())
        self.assertEqual(parse_query("aa:bb:cc:dd:ee:ff:00").macs, ())

    def test_long_label_like_token_is_linear(self):
        # A long token with no ':' or '=' must not backtrack quadratically (CodeQL py/polynomial-redos).
        import time
        for tok in ("_" * 20000, "g" * 20000 + "x", "_" * 20000 + ":"):
            start = time.perf_counter()
            parse_query(tok)
            self.assertLess(time.perf_counter() - start, 0.2, tok[:8])

    def test_bare_labels_are_dropped(self):
        # A label with its value split off by a space adds nothing to search.
        q = parse_query('MAC: aa:bb:cc:dd:ee:01 src= "bssid": wlan.sa= mac-address:')
        self.assertEqual(q.macs, ("aabbccddee01",))
        self.assertEqual(q.text, ())
        # A hex-only word with a colon is not a label; a word with text after it is not bare.
        self.assertEqual(parse_query("cafe: home:net").text, ("cafe:", "home:net"))

    def test_text_overflow_does_not_mark_the_mac_list_cut(self):
        words = " ".join(f"col{i}" for i in range(MAX_TEXT + 1))
        q = parse_query("aa:bb:cc:dd:ee:01 aa:bb:cc:dd:ee:02 " + words)
        self.assertEqual(len(q.text), MAX_TEXT)
        self.assertFalse(q.truncated)

    def test_partial_macs_are_macs(self):
        self.assertEqual(parse_query("aa:bb:cc").macs, ("aabbcc",))
        self.assertEqual(parse_query("aa:bb").macs, ("aabb",))
        self.assertEqual(parse_query("aa"), Query((), ("aa",), False))

    def test_hex_words_stay_text(self):
        q = parse_query("cafe deadbeef BEEF-CAFE aabbcc")
        self.assertEqual(q.macs, ())
        self.assertEqual(q.text, ("cafe", "deadbeef", "beef-cafe", "aabbcc"))
        self.assertEqual(parse_query("AABBCCDDEEFF").macs, ("aabbccddeeff",))

    def test_bad_pairs_are_text(self):
        for s in ("aa:bbb:cc", "aa:bb:cc:dd:ee:ff:00", "aa::bb", "aabbccddeef",
                  "aabbccddeeff0", "gg:hh"):
            self.assertEqual(parse_query(s), Query((), (s,), False), s)

    def test_caps(self):
        macs = " ".join(f"00:00:5e:00:{i // 256:02x}:{i % 256:02x}" for i in range(70))
        q = parse_query(macs)
        self.assertEqual(len(q.macs), MAX_MACS)
        self.assertEqual(MAX_MACS, 64)
        self.assertTrue(q.truncated)
        self.assertEqual(q.macs[-1], "00005e00003f")  # first 64 kept, in order
        words = parse_query("a b c d e f g h i")
        self.assertEqual(len(words.text), MAX_TEXT)
        self.assertEqual(MAX_TEXT, 8)
        self.assertFalse(words.truncated)  # extra words are dropped; only a cut MAC list is reported
        self.assertFalse(parse_query("aa:bb:cc:dd:ee:ff 11:22:33:44:55:66").truncated)
        exact = parse_query(" ".join(f"00:00:5e:00:00:{i:02x}" for i in range(64)))
        self.assertEqual(len(exact.macs), 64)
        self.assertFalse(exact.truncated)

    def test_duplicates_collapse(self):
        q = parse_query("AA:BB:CC:DD:EE:FF aabbccddeeff aa-bb-cc-dd-ee-ff")
        self.assertEqual(q.macs, ("aabbccddeeff",))
        self.assertEqual(parse_query("home HOME").text, ("home",))

    def test_empty(self):
        self.assertEqual(parse_query(None), Query((), (), False))
        self.assertEqual(parse_query("  "), Query((), (), False))
        self.assertEqual(parse_query(" ,;\n"), Query((), (), False))


class TestFts(unittest.TestCase):

    def test_mac_terms_or_text_and(self):
        self.assertEqual(
            fts_expression(parse_query("bob's cafe AA:BB:CC:DD:EE:FF 11:22:33")),
            '("bob"* AND "s"* AND "cafe"*) OR "aabbccddeeff"* OR "112233"*')

    def test_text_only(self):
        self.assertEqual(fts_expression(parse_query("examplenet")), '("examplenet"*)')

    def test_macs_only(self):
        self.assertEqual(
            fts_expression(parse_query("AA:BB:CC:DD:EE:FF 11:22:33:44:55:66")),
            '"aabbccddeeff"* OR "112233445566"*')

    def test_hostile(self):
        out = fts_expression(parse_query('x" OR 1=1; DROP TABLE devices; --'))
        self.assertEqual(
            out, '("x"* AND "or"* AND "1"* AND "1"* AND "drop"* AND "table"* AND "devices"*)')
        outside = re.sub(r'"[a-z0-9]+"', "", out)
        self.assertRegex(outside, r"^[*() ANDOR]*$")

    def test_nothing_to_match(self):
        self.assertEqual(fts_expression(parse_query("--- ;;")), "")
        self.assertEqual(fts_expression(parse_query("")), "")


if __name__ == "__main__":
    unittest.main()
