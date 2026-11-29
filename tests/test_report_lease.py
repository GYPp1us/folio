"""Run with python -B tests/test_report_lease.py."""
import importlib.util
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

spec = importlib.util.spec_from_file_location("gateway", Path(__file__).resolve().parents[1] / "deploy" / "report-gateway.py")
gateway = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gateway)


class ReportLease(unittest.TestCase):
    def test_renewal_cannot_revive_or_exceed_absolute_deadline(self):
        with TemporaryDirectory() as directory:
            gateway.STATE_DIR = Path(directory)
            start = 1700000000
            labels = {"folio.started": str(start), "folio.expires": str(start + 7200), "folio.publication": "00000000-0000-0000-0000-000000000001"}
            info = {"Id": "test-container", "Config": {"Labels": labels}, "State": {"Running": True}}
            self.assertEqual(gateway.expiry(info), start + 7200)
            lease = gateway.renew(info, start + 7200, start + 20)
            self.assertEqual(lease, start + 14400)
            self.assertEqual(gateway.expiry(info), lease)
            with self.assertRaises(ValueError):
                gateway.renew(info, start + 7200, start + 20)
            self.assertEqual(gateway.expiry({**info, "Id": "different-container"}), start + 7200)
            while lease < start + 86400:
                lease = gateway.renew(info, lease, start + 50)
            self.assertEqual(lease, start + 86400)
            for now in [start + 50, lease, lease + 1]:
                with self.assertRaises(ValueError):
                    gateway.renew(info, lease, now)
            info["State"]["Running"] = False
            with self.assertRaises(ValueError):
                gateway.renew(info, lease, start)
            del labels["folio.started"]
            info["Created"] = "2023-11-14T22:13:20.123456789Z"
            self.assertEqual(gateway.started(info), start)


if __name__ == "__main__":
    unittest.main()
