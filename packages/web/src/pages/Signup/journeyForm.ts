export interface SignupForm {
  productId: '' | 'payg' | 'cloud' | 'desktop';
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  confirmPassword: string;
  /** OAuth code from "Continue with Google" — non-empty means password auth is skipped. */
  googleCode: string;
  acceptedTerms: boolean;
}

export const defaultSignupForm: SignupForm = {
  productId: '',
  firstName: '',
  lastName: '',
  email: '',
  password: '',
  confirmPassword: '',
  googleCode: '',
  acceptedTerms: false,
};

export const STEPS = [
  { id: 'product', label: 'Choose Plan' },
  { id: 'info', label: 'Your Info' },
  { id: 'terms', label: 'Terms of Service' },
] as const;

export type StepId = typeof STEPS[number]['id'];
