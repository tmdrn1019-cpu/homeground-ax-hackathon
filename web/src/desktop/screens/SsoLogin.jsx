// 웹 첫 화면: 사내 SSO 로그인 데모. 사번 + 비밀번호 → 역할에 맞는 화면으로 이동.
// 서버 권한 확인은 기존 그대로(요청마다 사용자·역할 재확인). 로그인 없이 직원 선택으로 들어가는 길도 남긴다(심사용).
import { useState } from 'react';
import { Button, Field, Input, Notice, Panel } from '../ui.jsx';
import { findSsoUser } from './entryDirectory.mjs';

export default function SsoLogin({ users, onEnter, onSkip }) {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function submit(e) {
    e.preventDefault();
    if (!code.trim()) return setError('사번을 입력하세요.');
    if (!password) return setError('비밀번호를 입력하세요.');
    const user = findSsoUser(users || [], code);
    if (!user) return setError('등록되지 않은 사번입니다. 조직도에 있는 사번으로 로그인하세요.');
    setError('');
    setBusy(true);
    setTimeout(() => onEnter(user, user.role === 'admin' ? 'admin' : 'employee'), 600); // IdP 왕복을 흉내 내는 짧은 대기
  }

  return (
    <div style={{ width: '100%', maxWidth: 460, margin: '8vh auto 0' }}>
    <Panel title="사내 SSO 로그인" icon="user" className="dk-sso-panel">
      <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
        <Field label="사번">
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="예: EMP-003"
            autoComplete="username"
            autoFocus
          />
        </Field>
        <Field label="비밀번호">
          <Input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </Field>
        {error && <Notice tone="danger">{error}</Notice>}
        <Button variant="primary" type="submit" disabled={busy || !users}>
          {busy ? '인증 중…' : '로그인'}
        </Button>
        {onSkip && (
          <Button variant="ghost" onClick={onSkip}>
            로그인 없이 직원 선택으로 들어가기 (데모)
          </Button>
        )}
      </form>
    </Panel>
    </div>
  );
}
