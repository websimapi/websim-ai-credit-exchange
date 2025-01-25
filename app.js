function App() {
  const room = new WebsimSocket();
  const [credits, setCredits] = React.useState(0);
  const [offeredCredits, setOfferedCredits] = React.useState(0);
  const [error, setError] = React.useState(null);
  const [success, setSuccess] = React.useState(null);
  const [promptRequest, setPromptRequest] = React.useState(null);
  const [pendingRequest, setPendingRequest] = React.useState(null);

  // Get current offers from the collection
  const offers = React.useSyncExternalStore(
    room.collection('credit_offer').subscribe,
    room.collection('credit_offer').getList
  );

  // Get transactions from the collection
  const transactions = React.useSyncExternalStore(
    room.collection('credit_transaction').subscribe,
    room.collection('credit_transaction').getList
  );

  // Get current peers
  const peers = React.useSyncExternalStore(
    room.party.subscribe,
    () => room.party.peers
  );

  const handleOfferCredits = async () => {
    if (offeredCredits <= 0) {
      setError('Please enter a valid number of credits');
      return;
    }

    try {
      const existingOffers = offers.filter(o => o.username === room.party.client.username);
      for (const offer of existingOffers) {
        await room.collection('credit_offer').delete(offer.id);
      }

      await room.collection('credit_offer').create({
        credits: offeredCredits,
        status: 'available'
      });

      setSuccess('Credits offered successfully!');
      setOfferedCredits(0);
      setTimeout(() => setSuccess(null), 3000);
    } catch (err) {
      setError('Failed to offer credits');
      console.error(err);
    }
  };

  const handleRequestCredits = async (offer) => {
    setPromptRequest({
      targetUsername: offer.username,
      credits: offer.credits,
      offerId: offer.id
    });
  };

  const handleSubmitPrompt = async (prompt) => {
    try {
      room.send({
        type: 'credit_request',
        targetUsername: promptRequest.targetUsername,
        credits: promptRequest.credits,
        requesterUsername: room.party.client.username,
        prompt: prompt,
        offerId: promptRequest.offerId
      });

      setPendingRequest({
        targetUsername: promptRequest.targetUsername,
        prompt: prompt
      });
      setPromptRequest(null);
      setSuccess('Credit request sent!');
      setTimeout(() => setSuccess(null), 3000);
    } catch (err) {
      setError('Failed to send request');
      console.error(err);
    }
  };

  const handleProcessAIRequest = async (data) => {
    try {
      const response = await fetch('/api/ai_completion', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify({
          prompt: data.prompt,
          data: null
        }),
      });
      
      const result = await response.json();

      // Store the transaction
      await room.collection('credit_transaction').create({
        requester_username: data.requesterUsername,
        provider_username: room.party.client.username,
        prompt: data.prompt,
        response: result,
        credits: data.credits
      });

      // Delete the used offer
      await room.collection('credit_offer').delete(data.offerId);

      room.send({
        type: 'credit_response',
        targetUsername: data.requesterUsername,
        response: result
      });
    } catch (err) {
      console.error('Failed to process AI request:', err);
    }
  };

  // Handle incoming messages
  React.useEffect(() => {
    room.onmessage = (event) => {
      const data = event.data;
      if (data.type === 'credit_request' && data.targetUsername === room.party.client.username) {
        handleProcessAIRequest(data);
      } else if (data.type === 'credit_response' && data.targetUsername === room.party.client.username) {
        setPendingRequest(null);
      }
    };
  }, []);

  return (
    <div className="container">
      <div className="card">
        <h1>AI Credit Exchange</h1>
        <p>Share your AI credits with others in the community</p>
        
        <div className="credit-form">
          <input 
            type="number"
            value={offeredCredits}
            onChange={(e) => setOfferedCredits(parseInt(e.target.value) || 0)}
            placeholder="Credits"
            min="0"
          />
          <button onClick={handleOfferCredits}>Offer Credits</button>
        </div>

        {error && <p className="error">{error}</p>}
        {success && <p className="success">{success}</p>}

        <h2>Available Offers</h2>
        {offers.map(offer => {
          const isOnline = Object.values(peers).some(p => p.username === offer.username);
          
          return (
            <div key={offer.id} className="credit-offer">
              <img 
                src={`https://images.websim.ai/avatar/${offer.username}`}
                alt={offer.username}
                className="avatar"
              />
              <div className="user-info">
                <div>
                  <span className={`status ${isOnline ? 'online' : 'offline'}`}></span>
                  <span className="username">{offer.username}</span>
                </div>
                <div>{offer.credits} credits available</div>
              </div>
              {offer.username !== room.party.client.username && (
                <button 
                  onClick={() => handleRequestCredits(offer)}
                  disabled={!isOnline}
                >
                  Request Credits
                </button>
              )}
            </div>
          );
        })}

        <h2>Recent Transactions</h2>
        {transactions.map(transaction => (
          <div key={transaction.id} className="transaction">
            <div className="transaction-meta">
              From {transaction.provider_username} to {transaction.requester_username}
              <br />
              {new Date(transaction.created_at).toLocaleString()}
            </div>
            <div className="prompt">{transaction.prompt}</div>
            <div className="response">{transaction.response}</div>
          </div>
        ))}
      </div>

      {promptRequest && (
        <div>
          <div className="modal-backdrop" onClick={() => setPromptRequest(null)} />
          <div className="credit-request-modal">
            <h2>Request Credits</h2>
            <p>Enter your prompt to request {promptRequest.credits} credits from {promptRequest.targetUsername}</p>
            <textarea 
              className="prompt-input"
              placeholder="Enter your prompt here..."
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmitPrompt(e.target.value);
                }
              }}
            />
            <div className="button-group">
              <button onClick={() => setPromptRequest(null)}>Cancel</button>
              <button onClick={(e) => handleSubmitPrompt(e.target.previousElementSibling.value)}>
                Send Request
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingRequest && (
        <div className="credit-request-modal">
          <h2>Request Pending</h2>
          <p>Waiting for response from {pendingRequest.targetUsername}...</p>
          <div className="prompt">{pendingRequest.prompt}</div>
        </div>
      )}
    </div>
  );
}

ReactDOM.render(<App />, document.getElementById('root'));