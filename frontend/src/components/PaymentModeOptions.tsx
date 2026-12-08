// The payment modes (bank accounts and cash) used for every payment: customers,
// shops, suppliers and workers. Reports → Money In & Out groups money by these.
// When editing, a saved old mode (for example GPAY or IOB) is kept as an option,
// so the box shows it and saving can't quietly change it.
export const PAYMENT_MODES = ['SSS HDFC', 'SSS IOB', 'SVI HDFC', 'CASH'];

export function PaymentModeOptions({ current }: { current?: string | null }) {
  const modes = current && !PAYMENT_MODES.includes(current) ? [...PAYMENT_MODES, current] : PAYMENT_MODES;
  return (
    <>
      {modes.map((m) => (
        <option key={m}>{m}</option>
      ))}
    </>
  );
}
