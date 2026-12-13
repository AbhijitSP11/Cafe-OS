/** Re-mounts on every navigation inside this section, so each page eases in. */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="animate-page-enter">{children}</div>;
}
