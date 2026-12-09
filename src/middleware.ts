import NextAuth from "next-auth";
import { authConfig } from "./auth.config";

// Protege todas as páginas e APIs, exceto login/cadastro, arquivos estáticos e as funções do Netlify
// (/.netlify/functions/…, que têm a própria proteção pelo CRON_SECRET).
export default NextAuth(authConfig).auth;

export const config = {
  matcher: ["/((?!\\.netlify/|_next/static|_next/image|favicon.ico|icon.svg|icon-192.png|icon-512.png|apple-touch-icon.png|manifest.webmanifest|sw.js|offline.html|videos/).*)"],
};
