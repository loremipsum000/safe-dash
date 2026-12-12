export function WalletActivityLoading() {
  return (
    <section className="panel wallet" aria-busy="true">
      <div className="panel-heading">
        <h2>Wallet transactions</h2>
      </div>
      <div className="wallet-loading" role="status" aria-label="Loading Optimism wallet transactions">
        {Array.from({ length: 10 }, (_, i) => (
          <div key={i} />
        ))}
      </div>
    </section>
  );
}
