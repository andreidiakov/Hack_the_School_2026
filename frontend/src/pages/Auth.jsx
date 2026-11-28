import { useState } from 'react';
import { api, token } from '../api';
import { navigate } from '../lib';
import { Button, ErrorBox, Field, useApp } from '../ui';

const DEMO = [
  ['teacher@hse.ru', 'Преподаватель (ДМ, ТВ)'],
  ['senior@hse.ru', 'Старший ассистент ДМ и студент ТВ'],
  ['assistant1@hse.ru', 'Ассистент ДМ, право перепроверки'],
  ['assistant2@hse.ru', 'Ассистент ДМ'],
  ['student1@edu.hse.ru', 'Студент ДМ, группа 2402'],
];

function AuthShell({ title, children }) {
  return (
    <div className="auth">
      <div className="auth-side">
        <div className="brand brand-big"><span className="brand-mark">H&amp;H</span><span>Hooves and horns</span></div>
        <p>Сбор, распределение и проверка домашних заданий без закрепления ассистента за группой.</p>
        <ul>
          <li>работы распределяются между ассистентами автоматически</li>
          <li>статистика показывает, кто проверяет не так, как остальные</li>
          <li>перепроверка вслепую и ведомость без ручного переноса</li>
        </ul>
      </div>
      <div className="auth-main">
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}

export function Login() {
  const { reloadMe } = useApp();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { token: t } = await api('/auth/login', { method: 'POST', body: { email, password } });
      token.set(t);
      await reloadMe();
      navigate('#/');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Вход">
      <form className="stack" onSubmit={submit}>
        <Field label="Почта ВШЭ">
          <input id="login-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </Field>
        <Field label="Пароль">
          <input id="login-password" type="password" autoComplete="current-password" value={password}
            onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <ErrorBox error={error} />
        <Button type="submit" disabled={busy}>{busy ? 'Входим…' : 'Войти'}</Button>
        <p className="muted">Нет аккаунта? <a href="#/register">Зарегистрироваться по почте ВШЭ</a></p>
      </form>
      <div className="demo">
        <h4>Демо-аккаунты, пароль demo12345</h4>
        {DEMO.map(([em, label]) => (
          <button key={em} type="button" className="demo-row" onClick={() => { setEmail(em); setPassword('demo12345'); }}>
            <code>{em}</code><span>{label}</span>
          </button>
        ))}
      </div>
    </AuthShell>
  );
}

export function Register() {
  const { reloadMe } = useApp();
  const [form, setForm] = useState({ full_name: '', email: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { token: t } = await api('/auth/register', { method: 'POST', body: form });
      token.set(t);
      await reloadMe();
      navigate('#/');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Регистрация">
      <form className="stack" onSubmit={submit}>
        <Field label="ФИО"><input value={form.full_name} onChange={set('full_name')} required /></Field>
        <Field label="Почта ВШЭ" hint="Только @hse.ru или @edu.hse.ru. Курсы, куда вас уже добавили, появятся сразу.">
          <input type="email" value={form.email} onChange={set('email')} required />
        </Field>
        <Field label="Пароль" hint="Не короче 8 символов">
          <input type="password" autoComplete="new-password" value={form.password} onChange={set('password')} required minLength={8} />
        </Field>
        <ErrorBox error={error} />
        <Button type="submit" disabled={busy}>{busy ? 'Создаём…' : 'Создать аккаунт'}</Button>
        <p className="muted">Уже есть аккаунт? <a href="#/login">Войти</a></p>
      </form>
    </AuthShell>
  );
}
