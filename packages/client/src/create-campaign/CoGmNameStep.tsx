import InfoTooltip from './InfoTooltip.tsx';
import PasswordFields from './PasswordFields.tsx';

interface Props {
  title: string;
  name: string;
  onNameChange: (name: string) => void;
  password: string;
  onPasswordChange: (value: string) => void;
  confirmPassword: string;
  onConfirmPasswordChange: (value: string) => void;
  onSubmit: () => void;
}

export default function CoGmNameStep({ title, name, onNameChange, password, onPasswordChange, confirmPassword, onConfirmPasswordChange, onSubmit }: Props) {
  return (
    <div className="create-step">
      <div className="modal-header">
        <h1 className="modal-title">{title}</h1>
        <p className="modal-hint">The world starts empty: you build it from inside the game.</p>
      </div>
      <label className="modal-label">
        <span className="create-label-row">
          Game Name
          <InfoTooltip text="What this game will be called and saved as." />
        </span>
        <input
          className="modal-input"
          type="text"
          value={name}
          onChange={e => onNameChange(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && name.trim()) onSubmit(); }}
          autoFocus
        />
      </label>
      <PasswordFields password={password} onPasswordChange={onPasswordChange} confirmPassword={confirmPassword} onConfirmPasswordChange={onConfirmPasswordChange} />
    </div>
  );
}
