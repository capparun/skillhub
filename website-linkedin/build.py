from pathlib import Path
import shutil,json,subprocess,tempfile
root=Path(__file__).resolve().parents[1]
stage=Path(tempfile.mkdtemp(prefix='hunter-linkedin-website-'))
stage.mkdir(exist_ok=True)
files=['src/app/skills/linkedin/landing.tsx','src/app/skills/linkedin/landing.module.css','src/app/skills/linkedin/page.tsx','src/app/skills/linkedin/manual/page.tsx','src/app/skills/linkedin/manual/manual.module.css','src/app/skills/linkedin/manual/commands.json','src/lib/prompts.ts','src/lib/product-release.ts','src/lib/linkedin-upgrade-prompt.ts','package.json','tsconfig.json']
for name in files:
 p=stage/name;p.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(root/name,p)
p=stage/'src/app/skills/linkedin/install/page.tsx';p.parent.mkdir(exist_ok=True);shutil.copy2(root/'website-linkedin/release-client.tsx',p)
(stage/'next-env.d.ts').write_text('/// <reference types="next" />\n/// <reference types="next/image-types/global" />\n')
(stage/'src/app/layout.tsx').write_text('import "./globals.css";export default function Layout({children}:{children:React.ReactNode}){return <html lang="zh-CN"><body>{children}</body></html>;}')
(stage/'src/app/globals.css').write_text('html,body{margin:0;padding:0;background:#fff}html{scroll-behavior:smooth}button,input,select{font:inherit}')
(stage/'next.config.ts').write_text('export default {output:"export",assetPrefix:"/linkedin-site-assets",images:{unoptimized:true}};')
if not (stage/'node_modules').exists():(stage/'node_modules').symlink_to((root/'node_modules').resolve(),target_is_directory=True)
subprocess.run(['node',str(stage/'node_modules/next/dist/bin/next'),'build','--webpack'],cwd=stage,check=True)
print(stage/'out')
