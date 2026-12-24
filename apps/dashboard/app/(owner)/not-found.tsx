import Link from "next/link";

export default function NotFound() {
  return (
    <>
      <h1>Not found</h1>
      <p>This record does not exist in your business. <Link href="/receivables">Go to Bills</Link> or <Link href="/buyers">Buyers</Link>.</p>
    </>
  );
}
