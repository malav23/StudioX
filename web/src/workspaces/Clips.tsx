/** Clipping: one long recording → many shorts. In development; this page says what it will do. */
export function ClipsWorkspace() {
  return (
    <div className="ws">
      <header className="ws-head">
        <div>
          <h1 className="ws-title">
            Clips <span className="soon-tag">In development</span>
          </h1>
          <p className="ws-sub">Turn one long recording into several shorts. Each clip gets its own timeline, vertical framing and captions, and you edit it like any other.</p>
        </div>
      </header>
      <div className="clips-plan">
        <div className="plan-card">
          <h3>Find</h3>
          <p>Reads the transcript and audio for moments that stand on their own: a strong first line, a complete thought, a clear payoff. Each candidate comes with the reason it was picked.</p>
        </div>
        <div className="plan-card">
          <h3>Shape</h3>
          <p>Every pick becomes its own timeline, trimmed, reframed to 9:16 around the speaker, with filler words cut and a hook title. Claude can rework any of them over MCP.</p>
        </div>
        <div className="plan-card">
          <h3>Finish</h3>
          <p>Exports in a batch with Pro captions, scored against a reference if you set one.</p>
        </div>
      </div>
    </div>
  );
}
