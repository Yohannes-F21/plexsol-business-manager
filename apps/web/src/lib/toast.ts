import { toast } from "sonner";
import { ApiError } from "@/lib/api";

export function toastSuccess(title: string, description?: string) {
  toast.success(title, description ? { description } : undefined);
}

export function toastError(error: unknown, title = "Something went wrong") {
  const description =
    error instanceof ApiError
      ? error.message
      : error instanceof Error
        ? error.message
        : typeof error === "string"
          ? error
          : "Please try again.";

  toast.error(title, { description });
}
