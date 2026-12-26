let __construct = null;
let __createSession = null;
let __constructEvent = null;
let __retrieveSession = null;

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
        retrieve: async (...args) => {
          if (__retrieveSession) return __retrieveSession(...args);
          return { id: args[0], payment_status: 'paid', currency: 'eur', mode: 'payment', amount_total: 2500 };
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
StripeMock.__setRetrieveSession = (fn) => { __retrieveSession = fn; };
StripeMock.__reset = () => { __construct = null; __createSession = null; __constructEvent = null; __retrieveSession = null; };

module.exports = StripeMock;