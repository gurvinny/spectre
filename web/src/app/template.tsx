/**
 * Re-mounts on every navigation, so each page eases in instead of popping.
 */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="page-enter flex flex-col min-h-0 xl:flex-1">{children}</div>;
}
