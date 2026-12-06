import io
import importlib.util
import tarfile
import tempfile
import unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location('compare',Path(__file__).with_name('compare-linkedin-scripts.py'))
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
class Comparison(unittest.TestCase):
    def archive(self, root, name, files):
        path=Path(root)/name
        with tarfile.open(path,'w:gz') as archive:
            for name,body in files.items():
                raw=body.encode();entry=tarfile.TarInfo(name);entry.size=len(raw);archive.addfile(entry,io.BytesIO(raw))
        return path
    def test_changes(self):
        with tempfile.TemporaryDirectory() as root:
            a=self.archive(root,'a.tar.gz',{'package/a.js':'old','package/b.ps1':'old','package/SKILL.md':'old'})
            b=self.archive(root,'b.tar.gz',{'package/a.js':'new','package/c.mjs':'new','package/SKILL.md':'new'})
            self.assertEqual([(x['path'],x['change']) for x in module.compare(a,b)],[('package/a.js','modified'),('package/b.ps1','removed'),('package/c.mjs','added')])
            self.assertEqual(module.compare(a,a),[])
    def test_unsafe_path(self):
        with tempfile.TemporaryDirectory() as root:
            a=self.archive(root,'a.tar.gz',{'../bad.js':'x'})
            with self.assertRaises(ValueError):module.inventory(a)
if __name__=='__main__':unittest.main()
