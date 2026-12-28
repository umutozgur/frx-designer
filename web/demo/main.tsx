import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ReportDesigner, type ReportSchema } from '../src';
import '../src/styles.css';

async function request(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  if (!response.ok) {
    const problem = await response.json().catch(() => undefined);
    throw new Error(problem?.detail ?? `Sunucu hatası (${response.status})`);
  }
  return response;
}

function App() {
  const [state, setState] = useState<{ schema: ReportSchema; template: string }>();
  const [error, setError] = useState('');
  useEffect(() => {
    Promise.all([request('/api/schema').then((r) => r.json()), request('/api/template').then((r) => r.text())])
      .then(([schema, template]) => setState({ schema, template }), (reason: Error) => setError(reason.message));
  }, []);
  if (error) return <p>{error}</p>;
  if (!state) return null;
  return (
    <ReportDesigner
      {...state}
      onSave={async (body) => { await request('/api/template', { method: 'PUT', body }); }}
      onPreview={(body) => request('/api/preview', { method: 'POST', body }).then((r) => r.blob())}
    />
  );
}

createRoot(document.getElementById('root')!).render(<App />);
