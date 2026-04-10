import styles from "./LandingPage.module.scss";

interface LandingPageProps {
  onBeginClick: () => void;
}

export default function LandingPage({ onBeginClick }: LandingPageProps) {
  return (
    <div className={styles.container}>
      <p className={styles.instructions}>Fill the bucket</p>
      <p className={styles.instructions2}>
        <u>Quickly</u> Scoop the sand up.
        <br />
        <u>Carefully</u> move it above the bucket. <br />
        <u>Shake</u> the sand off.
      </p>
      <button onClick={onBeginClick} className={styles.button}>
        Begin
      </button>
    </div>
  );
}
