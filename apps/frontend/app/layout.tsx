import type {Metadata} from 'next';
import './globals.css';
export const metadata:Metadata={title:'ClientSphere | CRM workspace',description:'Customer relationships and sales operations'};
export default function Layout({children}:Readonly<{children:React.ReactNode}>){return <html lang="en"><body>{children}</body></html>;}
