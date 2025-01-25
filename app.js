function App() {
  const room = new WebsimSocket();
  const [credits, setCredits] = React.useState(0);
  const [offeredCredits, setOfferedCredits] = React.useState(0);
  const [error, setError] = React.useState(null);
  const [success, setSuccess] = React.useState(null);
  const [promptRequest, setPromptRequest] = React.useState(null);
  const [pendingRequest, setPendingRequest] = React.useState(null);
  const [incomingRequest, setIncomingRequest] = React.useState(null);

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
      // Show the incoming request modal to the credit owner
      setIncomingRequest(data);
    } catch (err) {
      console.error('Failed to process AI request:', err);
    }
  };

  const formatResponse = (response) => {
    if (typeof response === 'string') {
      return response;
    }
    
    // Handle potential HTML/CSS/JS responses that might be structured as objects
    if (typeof response === 'object') {
      if (response.html || response.css || response.javascript) {
        return (
          <div className="code-response">
            {response.html && (
              <div className="code-block">
                <h4>HTML:</h4>
                <pre>{response.html}</pre>
                <div className="preview">
                  <h4>Preview:</h4>
                  <div dangerouslySetInnerHTML={{ __html: response.html }} />
                </div>
              </div>
            )}
            {response.css && (
              <div className="code-block">
                <h4>CSS:</h4>
                <pre>{response.css}</pre>
              </div>
            )}
            {response.javascript && (
              <div className="code-block">
                <h4>JavaScript:</h4>
                <pre>{response.javascript}</pre>
                <button 
                  onClick={() => {
                    // Safely eval JS in an isolated context
                    try {
                      const result = eval(response.javascript);
                      console.log('Executed JS result:', result);
                    } catch (err) {
                      console.error('Error executing JS:', err);
                    }
                  }}
                  className="run-js-btn"
                >
                  Run JavaScript
                </button>
              </div>
            )}
          </div>
        );
      }
      
      // For other objects, pretty print them
      return (
        <pre className="json-response">
          {JSON.stringify(response, null, 2)}
        </pre>
      );
    }
    
    // Fallback for other types
    return String(response);
  };

  const renderTransaction = (transaction) => (
    <div key={transaction.id} className="transaction">
      <div className="transaction-meta">
        From {transaction.provider_username} to {transaction.requester_username}
        <br />
        {new Date(transaction.created_at).toLocaleString()}
      </div>
      <div className="prompt">{transaction.prompt}</div>
      <div className="response">
        {formatResponse(transaction.response)}
      </div>
    </div>
  );

  const handleAcceptRequest = async () => {
    if (!incomingRequest) return;

    try {
      const response = await fetch('/api/ai_completion', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify({
          prompt: incomingRequest.prompt,
          data: null
        }),
      });
      
      const result = await response.json();
      
      // Store the complete response object
      await room.collection('credit_transaction').create({
        requester_username: incomingRequest.requesterUsername,
        provider_username: room.party.client.username,
        prompt: incomingRequest.prompt,
        response: result,
        credits: incomingRequest.credits
      });

      // Delete the used offer
      await room.collection('credit_offer').delete(incomingRequest.offerId);

      room.send({
        type: 'credit_response',
        targetUsername: incomingRequest.requesterUsername,
        response: result
      });

      setIncomingRequest(null);
      setSuccess('Response sent successfully!');
      setTimeout(() => setSuccess(null), 3000);
    } catch (err) {
      setError('Failed to process request');
      console.error(err);
    }
  };

  const handleRejectRequest = () => {
    if (!incomingRequest) return;
    
    room.send({
      type: 'credit_rejected',
      targetUsername: incomingRequest.requesterUsername
    });
    
    setIncomingRequest(null);
  };

  // Handle incoming messages
  React.useEffect(() => {
    room.onmessage = (event) => {
      const data = event.data;
      if (data.type === 'credit_request' && data.targetUsername === room.party.client.username) {
        handleProcessAIRequest(data);
      } else if (data.type === 'credit_response' && data.targetUsername === room.party.client.username) {
        setPendingRequest(null);
      } else if (data.type === 'credit_rejected' && data.targetUsername === room.party.client.username) {
        setPendingRequest(null);
        setError('Credit request was rejected');
        setTimeout(() => setError(null), 3000);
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
        {transactions.map(renderTransaction)}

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

      {incomingRequest && (
        <div>
          <div className="modal-backdrop" onClick={() => setIncomingRequest(null)} />
          <div className="credit-request-modal">
            <h2>Incoming Credit Request</h2>
            <p>
              <strong>{incomingRequest.requesterUsername}</strong> is requesting to use {incomingRequest.credits} credits
            </p>
            <div className="prompt">{incomingRequest.prompt}</div>
            <div className="button-group">
              <button onClick={handleRejectRequest} className="reject-button">Reject</button>
              <button onClick={handleAcceptRequest} className="accept-button">Accept & Process</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

ReactDOM.render(<App />, document.getElementById('root'));