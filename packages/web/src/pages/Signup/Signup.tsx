import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '../../components/Button/Button';
import { Submit } from '../../components/Button/Submit/Submit';
import { Form, useFormContext } from '../../components/Form/Form';
import { Modal } from '../../components/Modal/Modal';
import { ProductStep } from './steps/ProductStep';
import { InfoStep } from './steps/InfoStep';
import { TermsStep } from './steps/TermsStep';
import { STEPS, defaultSignupForm, type SignupForm, type StepId } from './journeyForm';
import { consumeJourneySelection } from './journeySession';
import { purchaseUrl } from '../../data/products';
import { consumeReturnTo, goAfterAuth, rememberReturnTo } from '../../api/returnTo';
import api from '../../api/client';
import '../../styles/parchment.css';
import './Signup.css';

export function Signup() {
  const navigate = useNavigate();

  async function submit(form: SignupForm) {
    try {
      await api.auth.signup({
        ...(form.googleCode
          ? { googleCode: form.googleCode, scope: '' }
          : {
            firstName: form.firstName,
            lastName: form.lastName,
            email: form.email,
            password: form.password,
          }),
      });

      // Account made — now pay. Products are granted by the payments site once payment clears.
      // Pay as you go has nothing to pay for up front.
      if (form.productId && form.productId !== 'payg') {
        consumeReturnTo();
        window.location.assign(purchaseUrl(form.productId));
        return;
      }
      goAfterAuth(navigate, '/profile');
    } catch (error) {
      console.error('Signup failed:', error);
      alert('Failed to complete signup');
    }
  }

  return (
    <Form defaultFormObject={defaultSignupForm} submitAction={submit}>
      <SignupJourney />
    </Form>
  );
}

function SignupJourney() {
  const navigate = useNavigate();
  const formContext = useFormContext() as
    | { form: SignupForm; formActive: boolean; setForm: (f: Partial<SignupForm>) => void }
    | undefined;
  const [searchParams, setSearchParams] = useSearchParams();
  const [cancelOpen, setCancelOpen] = useState(false);
  const form = formContext?.form ?? defaultSignupForm;

  // The current step lives in the URL (?step=info) so the browser's back/forward buttons walk the
  // journey. Form state is in memory only, so a refresh or a hand-typed URL can point past what's
  // filled in — clamp to the first step that can't be advanced from yet.
  const firstBlocked = STEPS.findIndex(s => !canAdvanceStep(s.id, form));
  const maxReachable = firstBlocked === -1 ? STEPS.length - 1 : firstBlocked;
  const requested = Math.max(0, STEPS.findIndex(s => s.id === searchParams.get('step')));
  const stepIndex = Math.min(requested, maxReachable);
  const step = STEPS[stepIndex]!;
  const canAdvance = canAdvanceStep(step.id, form);

  useEffect(() => {
    if (requested > stepIndex) setSearchParams(stepParams(stepIndex), { replace: true });
  }, [requested, stepIndex, setSearchParams]);

  // Consumed exactly once per mount — the appliedRef guard keeps a StrictMode double-effect
  // from reading the (already-cleared) sessionStorage a second time and wiping the selection.
  const appliedSelection = useRef(false);
  useEffect(() => {
    if (appliedSelection.current) return;
    appliedSelection.current = true;
    // Entering the journey fresh (not a refresh part-way through, ?step=…) — take or clear ?returnTo=.
    if (searchParams.has('returnTo') || !searchParams.has('step')) rememberReturnTo(searchParams);
    const selection = consumeJourneySelection();
    if (selection.productId || selection.googleCode) {
      formContext?.setForm({
        ...(selection.productId && { productId: selection.productId }),
        ...(selection.googleCode && { googleCode: selection.googleCode }),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Steps are only ever pushed one at a time from the start, so the previous history entry is the
  // previous step — going back through history keeps the in-app Back and the browser's in sync.
  function goBack() {
    if (stepIndex > 0) navigate(-1);
  }

  function goNext() {
    if (stepIndex < STEPS.length - 1) setSearchParams(stepParams(stepIndex + 1));
  }

  return (
    <div className="journey--page parchment-shell">
      <aside className="journey--rail">
        <span className="journey--rail--wordmark">Untitled AI VTT</span>
        <ol className="journey--rail--steps">
          {STEPS.map((s, i) => (
            <li
              key={s.id}
              className={`journey--rail--step${i === stepIndex ? ' journey--rail--step--current' : ''}${i < stepIndex ? ' journey--rail--step--done' : ''}`}
            >
              {s.label}
            </li>
          ))}
        </ol>
      </aside>

      <div className="journey--main">
        <div className="journey--atmosphere" aria-hidden="true" />
        <div className={`journey--body${step.id === 'product' ? ' journey--body--wide' : ''}`}>
          <h1 className="journey--title">{step.label}</h1>
          {step.id === 'product' && <ProductStep />}
          {step.id === 'info' && <InfoStep />}
          {step.id === 'terms' && <TermsStep />}
        </div>

        <footer className="journey--footer">
          <Button variant="outline" color="danger" onClick={() => setCancelOpen(true)}>Cancel</Button>
          <div className="journey--footer--actions">
            <Button variant="outline" color="secondary" onClick={goBack} disabled={stepIndex === 0}>Back</Button>
            {step.id === 'terms' ? (
              <Submit disabled={!formContext?.formActive || !canAdvance}>Complete Signup</Submit>
            ) : (
              <Button onClick={goNext} disabled={!canAdvance}>Next</Button>
            )}
          </div>
        </footer>
      </div>

      <Modal isOpen={cancelOpen} onClose={() => setCancelOpen(false)}>
        <div className="journey--cancel-modal torn-parchment">
          <h2 className="journey--cancel-modal--title">Leave Signup?</h2>
          <p className="journey--cancel-modal--body">Your progress on this signup will be lost.</p>
          <div className="journey--cancel-modal--actions">
            <Button variant="outline" color="secondary" onClick={() => setCancelOpen(false)}>Keep Going</Button>
            <Button color="danger" onClick={() => navigate('/')}>Discard</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function stepParams(index: number) {
  return index === 0 ? {} : { step: STEPS[index]!.id };
}

function canAdvanceStep(id: StepId, form: SignupForm) {
  return id === 'product'
    ? form.productId !== ''
    : id === 'info'
    ? form.firstName.trim() !== '' && form.lastName.trim() !== '' && form.email.trim() !== ''
      && (form.googleCode !== '' || (form.password !== '' && form.password === form.confirmPassword))
    : form.acceptedTerms;
}
