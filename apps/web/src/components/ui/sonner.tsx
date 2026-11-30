import { Toaster as SonnerToaster } from "sonner";

export function Toaster() {
  return (
    <SonnerToaster
      position="top-right"
      richColors
      closeButton
      toastOptions={{
        classNames: {
          toast:
            "rounded-[14px] border border-border bg-card text-card-foreground shadow-[var(--shadow-dialog)]",
          title: "text-sm font-semibold text-foreground",
          description: "text-sm text-muted-foreground",
          success: "border-success/20",
          error: "border-destructive/20",
          actionButton: "bg-primary text-primary-foreground",
          cancelButton: "bg-secondary text-secondary-foreground",
          closeButton: "border-border bg-card text-muted-foreground",
        },
      }}
    />
  );
}
