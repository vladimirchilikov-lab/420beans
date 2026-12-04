let __construct = null;
let __createSession = null;
let __constructEvent = null;

class StripeMock {
  constructor(key) {
    this.key = key;
    __construct && __construct(key);
    this.checkout = {
      sessions: {
        create: async (...args) => {
          if (__createSession) return __createSession(...args);
          return { id: 'cs_test_1', url: 'https://stripe.test/session' };
        },
      },
    };
    this.webhooks = {
      constructEvent: (...args) => {
        if (__constructEvent) return __constructEvent(...args);
        return { type: 'checkout.session.completed', data: { object: { id: 'cs_test_1' } } };
      },
    };
  }
}

StripeMock.__setCreateSession = (fn) => { __createSession = fn; };
StripeMock.__setConstructEvent = (fn) => { __constructEvent = fn; };
StripeMock.__setConstruct = (fn) => { __construct = fn; };
StripeMock.__reset = () => { __construct = null; __createSession = null; __constructEvent = null; };

module.exports = StripeMock;