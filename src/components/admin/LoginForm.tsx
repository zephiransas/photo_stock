"use client";

import { useActionState } from "react";
import { login, type LoginState } from "@/app/admin/actions";

const initialState: LoginState = { error: null, email: "" };

export function LoginForm() {
  const [state, action, pending] = useActionState(login, initialState);
  return (
    <form action={action} className="space-y-4">
      <label className="block">
        <span className="text-sm text-neutral-600 dark:text-neutral-400">メールアドレス</span>
        <input
          name="email"
          type="email"
          defaultValue={state.email}
          key={state.email} // 送信後にフォームが初期化されても、入力したメールアドレスを残す
          autoComplete="username"
          required
          className="mt-1 block w-full rounded border border-neutral-300 bg-transparent px-3 py-2 dark:border-neutral-700"
        />
      </label>
      <label className="block">
        <span className="text-sm text-neutral-600 dark:text-neutral-400">パスワード</span>
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className="mt-1 block w-full rounded border border-neutral-300 bg-transparent px-3 py-2 dark:border-neutral-700"
        />
      </label>
      {state.error && <p className="text-sm text-red-600">{state.error}</p>}
      <button
        type="submit"
        disabled={pending}
        className="w-full rounded bg-neutral-900 px-4 py-2 text-white hover:bg-neutral-700 disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900"
      >
        {pending ? "ログイン中…" : "ログイン"}
      </button>
    </form>
  );
}
