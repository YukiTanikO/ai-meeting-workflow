import { AppHeader } from "@/components/app-header";

/**
 * Static shell only. Session reads happen inside <Suspense> boundaries
 * (header email, page data) so the shell can be prerendered (Cache Components).
 * Access control: src/proxy.ts + requireUser() in each page / action + RLS.
 */
export default function DocumentsLayout({ children }: LayoutProps<"/documents">) {
  return (
    <>
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">{children}</main>
    </>
  );
}
