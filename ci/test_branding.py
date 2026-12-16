"""Verify the approved asset inventory before building the images."""

import re
import struct
import unittest
from xml.etree import ElementTree

from images import ROOT, sbom_filename


class BrandingAssets(unittest.TestCase):
    def test_asset_formats_and_variants(self):
        directory = ROOT / "kw3-branding"
        palettes = {
            "": {"#071B2B", "#FFFFFF", "#00DCEB", "#008EBD"},
            "-light": {"#F0F6FA", "#071B2B", "#008EBD", "#C5EAF5"},
        }
        for product in ("workspace", "diagram-editor"):
            for suffix, palette in palettes.items():
                with self.subTest(product=product, suffix=suffix):
                    base = directory / f"kw3-{product}{suffix}"
                    svg = ElementTree.parse(base.with_suffix(".svg")).getroot()
                    self.assertEqual(svg.tag, "{http://www.w3.org/2000/svg}svg")
                    self.assertEqual(svg.attrib["viewBox"], "0 0 256 256")
                    for node in svg.iter():
                        self.assertIn(node.tag.split("}")[-1], {"svg", "rect", "g", "path"})
                        for attribute, value in node.attrib.items():
                            self.assertNotRegex(attribute, r"(?i)(href$|^on|style$)")
                            self.assertNotRegex(value, r"(?i)url\(")
                            if re.fullmatch(r"#[\dA-Fa-f]{6}", value):
                                self.assertIn(value.upper(), palette)
                    for size in (32, 192, 512):
                        png = base.with_name(f"{base.name}-{size}.png").read_bytes()
                        self.assertEqual(png[:16], b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
                        self.assertEqual(struct.unpack_from(">II", png, 16), (size, size))
                        self.assertIn(png[25], {4, 6}, "expected an alpha channel")
                    ico = base.with_suffix(".ico").read_bytes()
                    self.assertEqual(struct.unpack_from("<HHH", ico), (0, 1, 4))
                    sizes = set()
                    for offset in range(6, 70, 16):
                        width, height, _, _, _, _, length, start = struct.unpack_from("<BBBBHHII", ico, offset)
                        sizes.add((width, height))
                        self.assertGreaterEqual(start, 70)
                        self.assertLessEqual(start + length, len(ico))
                    self.assertEqual(sizes, {(size, size) for size in (16, 32, 48, 64)})

    def test_public_diagram_sbom_names(self):
        self.assertEqual(sbom_filename("diagram-editor"), "diagram-editor.cdx.json")
        for service in ("backend", "adapter", "export"):
            self.assertEqual(sbom_filename(f"diagram-{service}"), f"diagram-{service}.cdx.json")
        self.assertEqual(sbom_filename("frontend"), "frontend.cdx.json")
