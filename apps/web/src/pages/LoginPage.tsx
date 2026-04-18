import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useApp } from '../context/AppContext'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Card } from '../components/ui/Card'

export function LoginPage() {
  const { login, busy } = useApp()
  const navigate = useNavigate()
  const [form, setForm] = useState({ emailAddress: '', password: '' })
  const [localError, setLocalError] = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLocalError(null)
    try {
      await login(form.emailAddress, form.password)
      navigate('/dashboard')
    } catch (err) {
      setLocalError((err as Error).message)
    }
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-6">
      <Card className="w-full max-w-md space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Agreement Management</h1>
          <p className="mt-1 text-sm text-foreground/70">Sign in to continue</p>
        </div>

        <form className="space-y-4" onSubmit={handleSubmit}>
          <label className="block text-sm text-foreground">
            Email address
            <Input
              type="email"
              className="mt-1"
              value={form.emailAddress}
              onChange={(e) => setForm((f) => ({ ...f, emailAddress: e.target.value }))}
              autoComplete="email"
              required
            />
          </label>
          <label className="block text-sm text-foreground">
            Password
            <Input
              type="password"
              className="mt-1"
              value={form.password}
              onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
              autoComplete="current-password"
              required
            />
          </label>

          {localError && (
            <p className="text-sm text-red-400">{localError}</p>
          )}

          <Button type="submit" disabled={busy} className="w-full">
            {busy ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
      </Card>
    </div>
  )
}
