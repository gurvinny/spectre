"""Device role rule, client-evidence gate, threshold clamp (#205)."""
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
    ("threshold-not-clamped",
     "return max(1, int(value))",
     "return int(value)",
     "test_client_min_clamps_bad_settings"),
    ("threshold-bad-value-raises",
     "    except (TypeError, ValueError):\n        return CLIENT_MIN_DEFAULT\n",
     "    except ZeroDivisionError:\n        return CLIENT_MIN_DEFAULT\n",
     "test_client_min_clamps_bad_settings"),
]
