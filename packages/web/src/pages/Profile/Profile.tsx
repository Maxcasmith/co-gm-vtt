import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ParchmentLayout } from '../../components/ParchmentLayout/ParchmentLayout';
import { SignedInHeader } from '../../components/SignedInHeader/SignedInHeader';
import { DesktopCampaignModal } from '../../components/DesktopCampaignModal/DesktopCampaignModal';
import { LicenseModal } from '../../components/LicenseModal/LicenseModal';
import { Button } from '../../components/Button/Button';
import { CLIENT_URL, redirectToClientCreate } from '../../createCampaignHandoff';
import { PRODUCTS } from '../../data/products';
import { consumePendingCampaignTags, writePendingCampaignTags } from '../Signup/journeySession';
import { readUserSession } from '../../api/userSession';
import api from '../../api/client';
import './Profile.css';

interface ProfileLocationState {
  desktopCampaignTags?: string[];
}

function planDescription(products: string[] | null): string {
  if (products === null) return 'Loading your plan…';
  if (products.length === 0) return "You don't have an active plan yet.";
  const titles = products.map(code => PRODUCTS.find(p => p.id === code)?.title ?? code);
  return `You're on the ${titles.join(' + ')} plan.`;
}

export function Profile() {
  const location = useLocation();
  const navigate = useNavigate();
  const state = location.state as ProfileLocationState | null;
  const [desktopModalTags, setDesktopModalTags] = useState<string[] | null>(state?.desktopCampaignTags ?? null);
  const [licenseModalOpen, setLicenseModalOpen] = useState(false);
  const [me, setMe] = useState(readUserSession());
  const products = me?.products ?? null;
  const canReviewRefunds = me?.permissions?.includes('payments.refunds.view') ?? false;
  const canManageRoles = me?.permissions?.includes('roles.manage') ?? false;
  const canViewLogs = me?.permissions?.includes('payments.logs.view') ?? false;

  // "Create Campaign" clicked before signing up: once they've paid (payments sends them back
  // here), continue into the campaign flow for whichever product they now own.
  function continuePendingCampaign(owned: string[]) {
    const tags = consumePendingCampaignTags();
    if (!tags.length) return;
    if (owned.includes('cloud')) redirectToClientCreate(tags);
    else if (owned.includes('desktop')) setDesktopModalTags(tags);
    else writePendingCampaignTags(tags); // not paid yet — keep them for later
  }

  // Always re-fetch here (the cached copy may predate a purchase made on the payments site).
  useEffect(() => {
    api.auth.me()
      .then(user => {
        setMe(user);
        continuePendingCampaign(user.products);
      })
      .catch(() => setMe({ firstName: '', lastName: '', email: '', products: [], permissions: [] }));
  }, []);

  async function logOut() {
    await api.auth.logout().catch(() => {});
    navigate('/login');
  }

  return (
    <>
      <ParchmentLayout
        header={<SignedInHeader />}
        skeleton={<section className="profile--body" />}
      >
        <section className="profile--body parchment-container">
          <section className="profile--section">
            <h1 className="profile--section-title">Your Plan</h1>
            <p className="profile--section-body">{planDescription(products)}</p>
            <Link className="btn btn--outline btn--primary btn--md" to="/products">Change Plan</Link>
          </section>

          <section className="profile--section">
            <h1 className="profile--section-title">Billing</h1>
            <p className="profile--section-body">See your payments, request a refund, or manage your subscription.</p>
            <Link className="btn btn--outline btn--primary btn--md" to="/profile/billing">Billing</Link>
          </section>

          {(canReviewRefunds || canViewLogs || canManageRoles) && (
            <section className="profile--section">
              <h1 className="profile--section-title">Staff</h1>
              <p className="profile--section-body">Staff tools for refunds, payments and account roles.</p>
              <div className="profile--section-actions">
                {canReviewRefunds && <Link className="btn btn--outline btn--primary btn--md" to="/profile/staff/refunds">Refund Requests</Link>}
                {canViewLogs && <Link className="btn btn--outline btn--primary btn--md" to="/profile/staff/payments">Payment Logs</Link>}
                {canManageRoles && <Link className="btn btn--outline btn--primary btn--md" to="/profile/staff/roles">Roles</Link>}
              </div>
            </section>
          )}

          <section className="profile--section">
            <h1 className="profile--section-title">Play</h1>
            <p className="profile--section-body">Jump into the app to run or join a campaign.</p>
            <a className="btn btn--fill btn--primary btn--md" href={CLIENT_URL}>Play</a>
          </section>

          <section className="profile--section">
            <h1 className="profile--section-title">License</h1>
            <p className="profile--section-body">View or copy the license key linked to your account.</p>
            <Button variant="outline" onClick={() => setLicenseModalOpen(true)}>Show License</Button>
          </section>

          <section className="profile--section">
            <h1 className="profile--section-title">Log Out</h1>
            <p className="profile--section-body">Sign out of this account on this device.</p>
            <Button variant="outline" color="danger" onClick={logOut}>Log Out</Button>
          </section>
        </section>
      </ParchmentLayout>

      {desktopModalTags && (
        <DesktopCampaignModal tags={desktopModalTags} onClose={() => setDesktopModalTags(null)} />
      )}
      {licenseModalOpen && <LicenseModal onClose={() => setLicenseModalOpen(false)} />}
    </>
  );
}
