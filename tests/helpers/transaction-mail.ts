import { expect, type APIRequestContext } from '@playwright/test';

export async function transactionMail(request: APIRequestContext, path: string, subject: string) {
  const inbox = 'http://127.0.0.1:55424/api/v1';
  const response = await request.get(`${inbox}/messages?limit=150`);
  expect(response.status()).toBe(200);
  const { messages } = await response.json() as {
    messages: { ID: string; Subject: string; To: { Address: string }[] }[];
  };
  const matching = messages.filter(message => message.Subject === subject);
  const bodies = await Promise.all(matching.map(async message => {
    const detail = await request.get(`${inbox}/message/${message.ID}`);
    expect(detail.status()).toBe(200);
    const { Text } = await detail.json() as { Text: string };
    return { text: Text, recipients: message.To.map(recipient => recipient.Address) };
  }));
  return bodies.filter(message => message.text.includes(path));
}
