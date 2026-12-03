"""Check ROM descriptors for color variants of a shared transition mask."""

import unittest

from assetc_production_contract_tests import load_assetc_module


class TransitionMaskTests(unittest.TestCase):
    def setUp(self):
        self.assetc = load_assetc_module()
        self.frames = [[240] * 160 + [0], [0] * 161]

    def test_descriptors_share_the_same_mask_geometry(self):
        output = []
        self.assetc.emit_transition_masks(output, [self.frames], [
            {"mask_index": 0, "cover_rgb555": 0x021F},
            {"mask_index": 0, "cover_rgb555": 0},
        ])
        header = "\n".join(output)
        self.assertEqual(header.count("constexpr uint32_t transition_mask_"), 1)
        self.assertIn("{transition_mask_0, 2, 0x021F}", header)
        self.assertIn("{transition_mask_0, 2, 0x0000}", header)

    def test_rejects_bad_geometry_reference_and_rgb555(self):
        for variant, error in [
            ({"mask_index": 1, "cover_rgb555": 0}, "máscara de transição ausente"),
            ({"mask_index": 0, "cover_rgb555": 0x8000}, "Cor RGB555 inválida"),
            ({"mask_index": 0, "cover_rgb555": True}, "Cor RGB555 inválida"),
        ]:
            with self.subTest(variant=variant), self.assertRaisesRegex(SystemExit, error):
                self.assetc.emit_transition_masks([], [self.frames], [variant])


if __name__ == "__main__":
    unittest.main()
