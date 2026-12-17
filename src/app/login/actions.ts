"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/safe-redirect";

export type AuthFormState = {
  error?: string;
  message?: string;
  email?: string;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;

function readCredentials(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  return { email, password };
}

function validate(email: string, password: string, isSignUp: boolean): string | null {
  if (!email || !password) return "メールアドレスとパスワードを入力してください。";
  if (!EMAIL_RE.test(email)) return "メールアドレスの形式が正しくありません。";
  if (isSignUp && password.length < MIN_PASSWORD_LENGTH) {
    return `パスワードは${MIN_PASSWORD_LENGTH}文字以上にしてください。`;
  }
  return null;
}

export async function signIn(
  _prev: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const { email, password } = readCredentials(formData);
  const invalid = validate(email, password, false);
  if (invalid) return { error: invalid, email };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    // Do not reveal whether the email exists.
    const message =
      error.code === "email_not_confirmed"
        ? "メールアドレスの確認が完了していません。確認メールのリンクを開いてください。"
        : "メールアドレスまたはパスワードが正しくありません。";
    return { error: message, email };
  }

  redirect(safeNextPath(formData.get("next")));
}

export async function signUp(
  _prev: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const { email, password } = readCredentials(formData);
  const invalid = validate(email, password, true);
  if (invalid) return { error: invalid, email };

  const origin = (await headers()).get("origin") ?? "";
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: `${origin}/auth/confirm?next=/documents` },
  });

  if (error) {
    if (error.code === "weak_password") {
      return { error: "パスワードが弱すぎます。より複雑なパスワードを設定してください。", email };
    }
    return { error: "登録に失敗しました。時間をおいて再度お試しください。", email };
  }

  // Email confirmation disabled -> a session is issued immediately.
  if (data.session) redirect("/documents");

  return {
    message: "確認メールを送信しました。メール内のリンクを開いて登録を完了してください。",
    email,
  };
}

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
