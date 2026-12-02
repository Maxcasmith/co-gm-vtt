import { useNavigate } from 'react-router-dom';
import { Button } from '../../components/Button/Button';
import { CheckIcon } from '../../components/icons/Icons';
import { ParchmentLayout } from '../../components/ParchmentLayout/ParchmentLayout';
import { PageHeader } from '../../components/PageHeader/PageHeader';
import { PRODUCTS, purchaseUrl } from '../../data/products';
import { useProductPrices } from '../../data/useProductPrices';
import { PlanPrice } from '../../components/PlanPrice/PlanPrice';
import { isSignedIn } from '../../api/userSession';
import { writeJourneySelection } from '../Signup/journeySession';
import { withReturnTo } from '../../api/returnTo';
import './Products.css';

export function Products() {
  const navigate = useNavigate();
  const prices = useProductPrices();

  // Logged in: go straight to buying. Otherwise log in (or sign up from there) first, then come back
  // to the purchase page. The product is pre-picked in case they sign up instead.
  function choosePlan(id: (typeof PRODUCTS)[number]['id']) {
    // Pay as you go has nothing to buy: an account is all it takes.
    if (id === 'payg') {
      if (isSignedIn()) navigate('/profile');
      else {
        writeJourneySelection({ productId: id });
        navigate('/signup');
      }
      return;
    }
    if (isSignedIn()) {
      window.location.assign(purchaseUrl(id));
      return;
    }
    writeJourneySelection({ productId: id });
    navigate(withReturnTo('/login', purchaseUrl(id)));
  }

  return (
    <ParchmentLayout
      header={<PageHeader />}
      skeleton={
        <>
          <div className="products--intro parchment-container">
            <span className="skeleton products--skeleton--title" />
            <span className="skeleton products--skeleton--subtitle" />
          </div>
          <div className="products--grid parchment-container">
            {[0, 1, 2].map(i => (
              <section className="products--card" key={i}>
                <span className="skeleton products--skeleton--icon" />
                <span className="skeleton products--skeleton--card-title" />
                <span className="skeleton products--skeleton--tagline" />
                <span className="skeleton products--skeleton--price" />
                <div className="products--card--features">
                  {[0, 1, 2, 3].map(j => (
                    <span className="skeleton products--skeleton--feature" key={j} />
                  ))}
                </div>
                <span className="skeleton products--skeleton--button" />
              </section>
            ))}
          </div>
        </>
      }
    >
      <div className="products--intro parchment-container">
        <h1 className="products--intro--title">Three ways to play</h1>
        <p className="products--intro--subtitle">
          Play in the browser for free and pay only for the AI you use, take the cloud subscription with AI balance every month,
          or own the desktop app outright with a single license.
        </p>
      </div>

      <div className="products--grid parchment-container">
        {PRODUCTS.map(plan => (
          <section className="products--card" key={plan.id}>
            <plan.icon className="products--card--icon" />
            <h2 className="products--card--title">{plan.title}</h2>
            <p className="products--card--tagline">{plan.tagline}</p>
            <PlanPrice className="products--card--price" product={prices?.[plan.id]} />
            <ul className="products--card--features">
              {plan.features.map(f => (
                <li key={f}><CheckIcon className="products--card--check" /> {f}</li>
              ))}
            </ul>
            <Button variant={plan.ctaVariant} onClick={() => choosePlan(plan.id)}>{plan.cta}</Button>
          </section>
        ))}
      </div>
    </ParchmentLayout>
  );
}
