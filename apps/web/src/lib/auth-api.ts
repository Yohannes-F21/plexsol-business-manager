import {
  authSessionResponseSchema,
  forgotPasswordResponseSchema,
  forgotPasswordSchema,
  loginSchema,
  resetPasswordResponseSchema,
  resetPasswordSchema,
  type AuthSessionResponse,
  type ForgotPasswordInput,
  type ForgotPasswordResponse,
  type LoginInput,
  type ResetPasswordInput,
  type ResetPasswordResponse,
} from "@plexsol/shared";
import { apiFetch } from "./api";

export async function loginRequest(
  input: LoginInput,
): Promise<AuthSessionResponse> {
  const payload = loginSchema.parse(input);
  const data = await apiFetch<unknown>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return authSessionResponseSchema.parse(data);
}

export async function forgotPasswordRequest(
  input: ForgotPasswordInput,
): Promise<ForgotPasswordResponse> {
  const payload = forgotPasswordSchema.parse(input);
  const data = await apiFetch<unknown>("/api/auth/forgot-password", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return forgotPasswordResponseSchema.parse(data);
}

export async function resetPasswordRequest(
  input: ResetPasswordInput,
): Promise<ResetPasswordResponse> {
  const payload = resetPasswordSchema.parse(input);
  const data = await apiFetch<unknown>("/api/auth/reset-password", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return resetPasswordResponseSchema.parse(data);
}

export async function logoutRequest(): Promise<void> {
  await apiFetch<void>("/api/auth/logout", { method: "POST" });
}

export async function fetchCurrentSession(): Promise<AuthSessionResponse> {
  const data = await apiFetch<unknown>("/api/auth/me");
  return authSessionResponseSchema.parse(data);
}
