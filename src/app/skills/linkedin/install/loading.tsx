import Link from 'next/link';
import styles from '../landing.module.css';
export default function Loading(){return <main className={styles.page}><nav className={styles.nav} aria-label="LinkedIn 站点导航"><Link href="/skills/linkedin">产品介绍</Link><Link href="/skills/linkedin/install" aria-current="page">安装升级</Link><Link href="/skills/linkedin/manual">使用手册</Link></nav><h1>安装与升级</h1><p role="status">正在获取官方版本与升级指令…</p></main>;}
