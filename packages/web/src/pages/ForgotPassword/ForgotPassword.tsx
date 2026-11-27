import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Submit } from '../../components/Button/Submit/Submit';
import { Form } from '../../components/Form/Form';
import { Input } from '../../components/Input/Input';
import { ParchmentLayout } from '../../components/ParchmentLayout/ParchmentLayout';
import { PageHeader } from '../../components/PageHeader/PageHeader';
import api from '../../api/client';
import '../Login/Login.css';

const defaultForm = { email: '' };
type ForgotField = keyof typeof defaultForm;

export function ForgotPassword() {
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  async function submit(form: typeof defaultForm) {
    setError('');
    if (!form.email.trim()) {
      setError('Enter your email');
      return;
    }
    try {
      await api.auth.forgotPassword({ email: form.email.trim() });
      setSent(true);
    } catch (err) {
      console.error('Forgot password failed:', err);
      setError('Could not send the reset link. Try again.');
    }
  }

  return (
    <ParchmentLayout
      header={<PageHeader />}
      skeleton={
        <section className="login--hero">
          <div className="login--panel">
            <span className="skeleton login--skeleton--title" />
            <span className="skeleton login--skeleton--subtitle" />
            <span className="skeleton login--skeleton--field" />
            <span className="skeleton login--skeleton--submit" />
          </div>
        </section>
      }
    >
      <section className="login--hero">
        <div className="login--panel">
          <h1 className="login--panel--title">Forgot Password</h1>
          {sent ? (
            <p className="login--panel--subtitle">If that email is registered, a reset link is on its way. Check your inbox.</p>
          ) : (
            <>
              <p className="login--panel--subtitle">Enter your email and we'll send you a link to choose a new password.</p>
              <Form defaultFormObject={defaultForm} submitAction={submit}>
                <div className="login--panel--fields">
                  <Input<ForgotField> id="email" name="email" label="Email" type="email" placeholder="you@example.com" className="login--panel--input" />
                </div>
                {error && <p className="login--panel--error">{error}</p>}
                <Submit className="login--panel--submit">Send reset link</Submit>
              </Form>
            </>
          )}
          <Link className="login--panel--link" to="/login">Back to log in</Link>
        </div>
      </section>
    </ParchmentLayout>
  );
}
