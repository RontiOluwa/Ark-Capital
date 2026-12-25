import { Suspense } from 'react';
import { Portfolio } from '../portfolio';

export default function TransactionsPage() {
  return <Suspense fallback={<p role="status">Loading transactions…</p>}><Portfolio screen="transactions" /></Suspense>;
}
