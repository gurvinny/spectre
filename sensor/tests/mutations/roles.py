"""Device role rule, client-evidence gate, MAC group bit (#205)."""
TARGET = "spectre/roles.py"
TESTS = "tests/test_roles.py"

MUTATIONS = [
    ("role-min-off-by-one",
     'return "both" if client_frames >= client_min else "ap"',
     'return "both" if client_frames > client_min else "ap"',
     "test_role_table"),
    ("role-ignores-evidence",
     '    if not ap_evidence:\n        return "client"\n',
     '',
     "test_role_table"),
    ("gate-accepts-fromds",
     "and ev.fc_flags & _DS_BITS == TO_DS)",
     "and ev.fc_flags & TO_DS)",
     "test_client_frame_gate"),
    ("gate-any-type",
     'return (ev.frame_type == "DATA" and ev.fc_flags is not None',
     'return (ev.fc_flags is not None',
     "test_client_frame_gate"),
    ("group-bit-wrong",
     "return bool(int(mac[:2], 16) & 1)",
     "return bool(int(mac[:2], 16) & 2)",
     "test_is_group"),
    ("group-missing-is-station",
     "    if not mac:\n        return True\n",
     "    if not mac:\n        return False\n",
     "test_is_group"),
]
