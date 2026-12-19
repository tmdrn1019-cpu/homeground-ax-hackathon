// AI 운영 도우미 — 운영 통계 페이지 상단 전체 폭 대화형 에이전트 섹션 (읽기 전용).
// 서버 /api/agent/finance/chat과 대화하며, 도구 실행 결과·근거 표·화면 이동·후속 운행 조사를 제공한다.
import { useEffect, useRef, useState } from 'react';
import { Badge, Button, Icon, Input, Notice, Panel } from '../../ui.jsx';
import { errorText } from '../../lib/model.mjs';

const SESSION_STORAGE_KEY = 'drive_finance_agent_chat_v1';

export const FINANCE_AGENT_CHIPS = [
  '이번 달 운영비가 왜 많이 나왔어? 줄일 방법 있어?',
  '미확인 기록 정리해줘',
  '배차 바꾸면 얼마 아껴?',
  '차량 늘려야 해, 줄여도 돼?',
  '오늘 유가',
  '내일 오전 200km 차량 추천',
  '빠진 데이터 점검',
];

const CAPABILITY_BADGES = [
  { label: '운행기록 자동 검토', priority: '최우선', tone: 'danger' },
  { label: '비용 절감 분석', priority: '최우선', tone: 'danger' },
  { label: '경제적 배차 추천', priority: '최우선', tone: 'danger' },
  { label: '차량 증차·감차 판단', priority: '높음', tone: 'warning' },
];

const GREETING_MESSAGE = {
  id: 'greeting',
  role: 'assistant',
  content: '안녕하세요. 이번 달 운영비 원인, 배차 절감, 미확인 운행 검토, 유가, 차량 증차·감차까지 질문해 보세요. 모든 조회는 읽기 전용입니다.',
  provider: null,
  points: [],
  actions: [],
  toolCalls: [],
  followUps: [],
};

function sourceBadgeTone(source) {
  if (source === '실측') return 'success';
  if (source === '시연용 가상') return 'warning';
  if (source === '관리자 입력' || source === '추정') return 'info';
  return 'neutral';
}

function actionIcon(tab) {
  if (tab === 'dispatch') return 'fuel';
  if (tab === 'review') return 'search';
  if (tab === 'reservation') return 'car';
  return 'wallet';
}

function formatToolCallTag(tc) {
  const args = tc?.args || {};
  const vals = Object.values(args).filter((v) => v !== null && v !== undefined && v !== '');
  return vals.length > 0 ? `${tc.name}(${vals.join(', ')})` : `${tc.name}()`;
}

function loadSavedMessages() {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return [GREETING_MESSAGE];
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return [GREETING_MESSAGE];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {
    // ignore storage errors
  }
  return [GREETING_MESSAGE];
}

function saveMessages(messages) {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(messages.slice(-24)));
  } catch {
    // ignore storage errors
  }
}

export default function FinanceAgent({ api, month, settings, onAction }) {
  const [messages, setMessages] = useState(() => loadSavedMessages());
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [collapsed, setCollapsed] = useState(false);
  const threadRef = useRef(null);
  const reqSeq = useRef(0);

  useEffect(() => {
    saveMessages(messages);
  }, [messages]);

  useEffect(() => {
    if (!collapsed && threadRef.current) {
      const container = threadRef.current;
      const lastMsg = messages[messages.length - 1];
      if (!sending && lastMsg && lastMsg.role === 'assistant' && lastMsg.id !== 'greeting') {
        const userRows = container.querySelectorAll('.dk-chat-row.is-user');
        const lastUserRow = userRows[userRows.length - 1];
        if (lastUserRow) {
          container.scrollTop = Math.max(0, lastUserRow.offsetTop - container.offsetTop - 8);
          return;
        }
      }
      container.scrollTop = container.scrollHeight;
    }
  }, [messages, sending, collapsed]);

  async function sendMessage(rawText) {
    const text = String(rawText || '').trim();
    if (!text || sending) return;

    const seq = ++reqSeq.current;
    const userMsg = {
      id: `u-${Date.now()}-${seq}`,
      role: 'user',
      content: text,
    };

    const nextList = [...messages, userMsg];
    setMessages(nextList);
    setDraft('');
    setSending(true);
    setError(null);
    if (collapsed) setCollapsed(false);

    // Build API payload (max 12 messages, excluding synthetic greeting)
    const apiMessages = nextList
      .filter((m) => m.id !== 'greeting')
      .slice(-12)
      .map((m) => ({ role: m.role, content: String(m.content || '').slice(0, 500) }));

    try {
      const res = await api.post('/agent/finance/chat', {
        messages: apiMessages,
        month,
        settings,
      });
      if (seq !== reqSeq.current) return;

      const reply = res?.reply || {};
      const assistantMsg = {
        id: `a-${Date.now()}-${seq}`,
        role: 'assistant',
        content: reply.answer || '응답을 생성하지 못했습니다.',
        provider: res?.provider || 'template',
        grounded: res?.grounded !== false,
        points: Array.isArray(reply.points) ? reply.points : [],
        actions: Array.isArray(reply.actions) ? reply.actions : [],
        toolCalls: Array.isArray(reply.toolCalls) ? reply.toolCalls : [],
        followUps: Array.isArray(reply.followUps) ? reply.followUps : [],
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      if (seq !== reqSeq.current) return;
      setError(err);
    } finally {
      if (seq === reqSeq.current) setSending(false);
    }
  }

  function handleReset() {
    reqSeq.current += 1;
    setSending(false);
    setError(null);
    setDraft('');
    setMessages([GREETING_MESSAGE]);
  }

  function handleSubmit(e) {
    e.preventDefault();
    sendMessage(draft);
  }

  const modeBadgeText = settings?.mode === 'demo' ? '시연 사례' : '실제 데이터';

  return (
    <Panel className="dk-agent-section" aria-label="AI 운영 도우미">
      <header className="dk-agent-header">
        <div className="dk-agent-head-left">
          <div className="dk-agent-title-row">
            <h2 className="dk-panel-title">
              <Icon name="chart" size={22} />
              AI 운영 도우미
            </h2>
            <Badge tone={settings?.mode === 'demo' ? 'warning' : 'success'}>{modeBadgeText}</Badge>
          </div>
          <div className="dk-agent-caps" aria-label="지원 기능">
            {CAPABILITY_BADGES.map((cap) => (
              <span key={cap.label} className="dk-agent-cap-item">
                <Badge tone={cap.tone}>{cap.priority}</Badge>
                <span className="dk-agent-cap-text">{cap.label}</span>
              </span>
            ))}
          </div>
        </div>

        <div className="dk-actions" style={{ gap: 8 }}>
          <Button variant="ghost" className="dk-btn-sm" onClick={handleReset} disabled={sending}>
            새 대화
          </Button>
          <Button
            variant="ghost"
            className="dk-btn-sm"
            onClick={() => setCollapsed((c) => !c)}
            aria-expanded={!collapsed}
          >
            {collapsed ? '펼치기' : '접기'}
          </Button>
        </div>
      </header>

      {!collapsed && (
        <>
          {/* 추천 질문 칩 */}
          <div className="dk-agent-chips" role="group" aria-label="추천 질문">
            {FINANCE_AGENT_CHIPS.map((label, idx) => (
              <button
                key={label}
                type="button"
                className={`dk-agent-chip ${idx === 0 ? 'is-featured' : ''}`}
                onClick={() => sendMessage(label)}
                disabled={sending}
              >
                {label}
              </button>
            ))}
          </div>

          {/* 대화 말풍선 영역 (높이 제한 + 내부 스크롤) */}
          <div ref={threadRef} className="dk-agent-thread" role="log" aria-live="polite" aria-label="대화 내역">
            {messages.map((msg) => {
              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="dk-chat-row is-user">
                    <div className="dk-chat-bubble is-user">{msg.content}</div>
                  </div>
                );
              }

              return (
                <div key={msg.id} className="dk-chat-row is-assistant">
                  <div className="dk-chat-bubble is-assistant">
                    {msg.provider && (
                      <div className="dk-chat-meta">
                        <span className="dk-chat-sender">AI 운영 도우미</span>
                        <Badge tone={msg.provider === 'template' ? 'neutral' : 'info'}>
                          {msg.provider === 'template' ? '기본 분석' : msg.provider === 'local' ? '사내 LLM' : 'AI'}
                        </Badge>
                      </div>
                    )}

                    <div className="dk-agent-answer">{msg.content}</div>

                    {Array.isArray(msg.points) && msg.points.length > 0 && (
                      <div className="dk-agent-points-wrap">
                        <table className="dk-agent-points">
                          <thead>
                            <tr>
                              <th scope="col">항목</th>
                              <th scope="col" className="is-right">값</th>
                              <th scope="col" className="is-right">출처</th>
                            </tr>
                          </thead>
                          <tbody>
                            {msg.points.map((pt, idx) => (
                              <tr key={`${pt.label}-${idx}`}>
                                <td className="dk-agent-pt-label">{pt.label}</td>
                                <td className="dk-agent-pt-val">{pt.value}</td>
                                <td className="dk-agent-pt-src">
                                  <Badge tone={sourceBadgeTone(pt.source)}>{pt.source}</Badge>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {Array.isArray(msg.actions) && msg.actions.length > 0 && (
                      <div className="dk-agent-actions">
                        {msg.actions.map((act, idx) => (
                          <Button
                            key={`${act.tab}-${act.tripId ?? ''}-${idx}`}
                            variant="secondary"
                            className="dk-btn-sm"
                            onClick={() => onAction && onAction(act)}
                          >
                            <Icon name={actionIcon(act.tab)} size={15} />
                            {act.label}
                          </Button>
                        ))}
                      </div>
                    )}

                    {Array.isArray(msg.followUps) && msg.followUps.length > 0 && (
                      <div className="dk-agent-followups">
                        {msg.followUps.map((fu) => (
                          <button
                            key={fu.query}
                            type="button"
                            className="dk-agent-chip dk-agent-followup-btn"
                            onClick={() => sendMessage(fu.query)}
                            disabled={sending}
                          >
                            {fu.label}
                          </button>
                        ))}
                      </div>
                    )}

                    {Array.isArray(msg.toolCalls) && msg.toolCalls.length > 0 && (
                      <details className="dk-agent-tools">
                        <summary className="dk-agent-tools-summary">
                          사용한 도구 ({msg.toolCalls.length}건): {msg.toolCalls.map(formatToolCallTag).join(' · ')}
                        </summary>
                        <ul className="dk-agent-tools-list">
                          {msg.toolCalls.map((tc, idx) => (
                            <li key={`${tc.name}-${idx}`}>
                              <strong>{formatToolCallTag(tc)}</strong> — {tc.summary}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                </div>
              );
            })}

            {sending && (
              <div className="dk-chat-row is-assistant">
                <div className="dk-chat-bubble is-assistant dk-chat-typing" role="status" aria-label="답변 작성 중">
                  <span className="dk-typing-dot" />
                  <span className="dk-typing-dot" />
                  <span className="dk-typing-dot" />
                  <span className="dk-muted" style={{ fontSize: 13 }}>데이터를 조회해 정리하고 있습니다</span>
                </div>
              </div>
            )}
          </div>

          {error && (
            <Notice tone="danger">
              {error?.userMessage || errorText(error)}
            </Notice>
          )}

          {/* 하단 입력창 */}
          <form className="dk-agent-form" onSubmit={handleSubmit}>
            <Input
              type="text"
              className="dk-input dk-input-sm dk-agent-input"
              placeholder="예) 이번 달 차량 운영비가 왜 이렇게 많이 나왔어? 줄일 방법 있어?"
              aria-label="AI 운영 도우미 질문 입력"
              maxLength={500}
              value={draft}
              disabled={sending}
              onChange={(e) => setDraft(e.target.value)}
            />
            <Button
              type="submit"
              variant="primary"
              className="dk-btn-sm"
              disabled={sending || !draft.trim()}
            >
              <Icon name="send" size={15} />
              보내기
            </Button>
          </form>
        </>
      )}
    </Panel>
  );
}
