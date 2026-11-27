import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '../../components/Button/Button';
import { Submit } from '../../components/Button/Submit/Submit';
import { Form } from '../../components/Form/Form';
import { Input } from '../../components/Input/Input';
import { ParchmentLayout } from '../../components/ParchmentLayout/ParchmentLayout';
import { PageHeader } from '../../components/PageHeader/PageHeader';
import api from '../../api/client';
import '../Login/Login.css';

// Mirrors the api's MIN_PASSWORD_LENGTH (ResetPasswordCommandHandler); the api re-checks.
const MIN_PASSWORD_LENGTH = 8;
const defaultForm = { password: '', confirmPassword: '' };
type ResetField = keyof typeof defaultForm;

function BadLink() {
  return (
    <>
      <p className="login--panel--error">This reset link is invalid or has expired.</p>
      <Link className="login--panel--link" to="/forgot-password">Request a new link</Link>
    </>
  );
}

export function ResetPassword() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [error, setError] = useState('');
  const [badLink, setBadLink] = useState(!token);
  const [done, setDone] = useState(false);

  async function submit(form: typeof defaultForm) {
    setError('');
    if (form.password.length < MIN_PASSWORD_LENGTH) {
      setError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
      return;
    }
    if (form.password !== form.confirmPassword) {
      setError('Passwords do not match');
      return;
    }
    try {
      await api.auth.resetPassword({ token, newPassword: form.password });
      setDone(true);
    } catch (err) {
      if ((err as { code?: string }).code === 'INVALID_RESET_TOKEN') {
        setBadLink(true);
        return;
      }
      console.error('Reset password failed:', err);
      setError('Could not reset the password. Try again.');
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
          <h1 className="login--panel--title">Reset Password</h1>
          {badLink && <BadLink />}
          {!badLink && done && (
            <>
              <p className="login--panel--subtitle">Password reset. You can log in with it now.</p>
              <Button onClick={() => navigate('/login')}>Log in</Button>
            </>
          )}
          {!badLink && !done && (
            <Form defaultFormObject={defaultForm} submitAction={submit}>
              <div className="login--panel--fields">
                <Input<ResetField> id="password" name="password" label="New password" type="password" placeholder="••••••••" className="login--panel--input" />
                <Input<ResetField> id="confirmPassword" name="confirmPassword" label="Confirm password" type="password" placeholder="••••••••" className="login--panel--input" />
              </div>
              {error && <p className="login--panel--error">{error}</p>}
              <Submit className="login--panel--submit">Reset password</Submit>
            </Form>
          )}
        </div>
      </section>
    </ParchmentLayout>
  );
}
