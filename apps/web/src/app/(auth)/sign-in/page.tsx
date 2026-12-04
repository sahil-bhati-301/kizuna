import { Button, Card, CardContent, CardHeader, CardTitle, Input } from '@kizuna/ui';

export default function SignInPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md items-center p-6">
      <Card className="w-full">
        <CardHeader>
          <CardTitle>Sign in</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-4 text-sm text-muted-foreground">
            Placeholder. Sign-in arrives in W06-6.
          </p>
          <label htmlFor="email" className="mb-1 block text-sm font-medium">
            Email
          </label>
          <Input id="email" type="email" disabled />
          <Button className="mt-4 w-full" disabled>
            Continue
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
