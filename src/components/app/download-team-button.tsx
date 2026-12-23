import { Download } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * One click: the whole media team as an Excel file (see /secretary/export).
 *
 * A plain link rather than next/link: it is a file download, not a page, so
 * there is nothing to prefetch or render client-side, and the browser's own
 * download handling shows progress and saves it.
 */
export function DownloadTeamButton({
  variant = "secondary",
  className,
}: {
  variant?: "default" | "secondary" | "outline";
  className?: string;
}) {
  return (
    <a
      href="/secretary/export"
      download
      className={cn(buttonVariants({ variant }), className)}
      title="Members, subunits, attendance registers and the full attendance log in one Excel file"
    >
      <Download className="h-4 w-4" />
      Download everything (Excel)
    </a>
  );
}
