export default function Home() {
  return (
    <main>
      <section className="hero">
        <span className="tag">CLIENTSPHERE</span>
        <h1>Build stronger customer relationships.</h1>
        <p>
          Manage leads, customers, sales opportunities and
          intelligent business workflows in one workspace.
        </p>
        <span className="status">Development environment</span>
      </section>

      <section className="modules">
        {[
          "Lead Management",
          "Customer Relationships",
          "Sales Pipeline",
          "Workflow Automation",
          "Sales Intelligence",
          "AI Sales Assistant"
        ].map((module) => (
          <article key={module}>
            <h2>{module}</h2>
            <p>Planned module</p>
          </article>
        ))}
      </section>
    </main>
  );
}
