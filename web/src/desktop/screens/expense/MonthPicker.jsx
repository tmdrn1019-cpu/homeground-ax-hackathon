import { useState } from 'react';
import { Field, Input } from '../../ui.jsx';
import { todayKst } from '../../lib/format.mjs';

// 정산 월은 S26·S27·S41이 같이 쓴다. 화면을 옮겨도 유지.
const KEY = 'dk-expense-month';
export function useMonth() {
  const [month, setMonth] = useState(() => sessionStorage.getItem(KEY) || todayKst().slice(0, 7));
  return [month, (m) => { sessionStorage.setItem(KEY, m); setMonth(m); }];
}

// 원본 시안의 채운 입력칸 (브라우저가 "2026년 12월"로 표시)
export default function MonthPicker({ month, onChange, label = '조회 기간' }) {
  return (
    <Field label={label} icon="doc">
      <Input type="month" value={month} required onChange={(e) => { if (/^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value)) onChange(e.target.value); }} />
    </Field>
  );
}
