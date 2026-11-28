import { useState } from 'react';
import { api } from '../api';
import { ROLE } from '../lib';
import { Badge, Button, Card, ErrorBox, Field, useApp } from '../ui';

export default function Profile() {
  const { me, reloadMe, toast } = useApp();
  const [form, setForm] = useState({ full_name: me.user.full_name, telegram: me.user.telegram || '', vk: me.user.vk || '' });
  const [error, setError] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const save = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/me', { method: 'PATCH', body: form });
      await reloadMe();
      toast('Профиль сохранён');
    } catch (err) { setError(err); }
  };

  return (
    <div className="narrow">
      <h1>Профиль</h1>
      <div className="grid-2">
        <Card title="Контакты">
          <form className="stack" onSubmit={save}>
            <Field label="Почта"><input value={me.user.email} disabled /></Field>
            <Field label="ФИО"><input value={form.full_name} onChange={set('full_name')} required /></Field>
            <Field label="Telegram" hint="Студенты увидят его в карточке проверенной работы">
              <input value={form.telegram} onChange={set('telegram')} placeholder="@username" />
            </Field>
            <Field label="VK"><input value={form.vk} onChange={set('vk')} placeholder="vk.com/username" /></Field>
            <ErrorBox error={error} />
            <Button type="submit">Сохранить</Button>
          </form>
        </Card>
        <Card title="Мои курсы и роли">
          {me.memberships.length === 0 && <p className="muted">Вас пока не добавили ни в один курс.</p>}
          <ul className="plain-list">
            {me.memberships.map((m) => (
              <li key={m.member_id}>
                <a href={`#/c/${m.course_id}`}>{m.title}</a>
                <span className="muted"> · {m.academic_year}, модуль {m.module}</span>{' '}
                <Badge tone={m.role === 'student' ? 'neutral' : 'info'}>{ROLE[m.role]}</Badge>
              </li>
            ))}
          </ul>
          <p className="muted small">Роль задаётся в каждом курсе отдельно: в одном курсе можно вести занятия, а в другом учиться.</p>
        </Card>
      </div>
    </div>
  );
}
