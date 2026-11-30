import { z } from "zod";

export const userRoleSchema = z.enum(["ADMIN", "STAFF"]);

export const loginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email().max(255),
});

export const resetPasswordSchema = z
  .object({
    token: z.string().trim().min(20).max(200),
    password: z.string().min(10).max(128),
    confirmPassword: z.string().min(10).max(128),
  })
  .refine((value) => value.password === value.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export const forgotPasswordResponseSchema = z.object({
  ok: z.literal(true),
  message: z.string(),
});

export const resetPasswordResponseSchema = z.object({
  ok: z.literal(true),
  message: z.string(),
});

export const publicUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  name: z.string(),
  role: userRoleSchema,
});

export const authSessionResponseSchema = z.object({
  user: publicUserSchema,
});

export type LoginInput = z.infer<typeof loginSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ForgotPasswordResponse = z.infer<typeof forgotPasswordResponseSchema>;
export type ResetPasswordResponse = z.infer<typeof resetPasswordResponseSchema>;
export type PublicUser = z.infer<typeof publicUserSchema>;
export type AuthSessionResponse = z.infer<typeof authSessionResponseSchema>;
export type UserRole = z.infer<typeof userRoleSchema>;
